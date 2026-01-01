import * as fs from 'fs';
import { getDatabase } from '../lib/db.js';
import { getPriceAt, getPriceRange } from './prices.js';
import { calculateDailyReturns, standardDeviation, getTemporalFeatures } from '../lib/features.js';

const MAX_FEATURE_AGE_DAYS = 7;
const MIN_PREDICTIONS_FOR_ESTABLISHED = 20;
const MIN_PREDICTIONS_FOR_ACCURACY = 20;
const MIN_PRICES_FOR_VOLATILITY = 15;

export interface ChannelPopulationStats {
  avgAccuracy30d: number;
  avgVelocityTrend: number;
  avgConfidence30d: number;
}

/**
 * Get population-level statistics from the latest channel_features snapshot.
 * Used as priors for cold-start channels.
 */
export async function getChannelPopulationStats(): Promise<ChannelPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(accuracy_30d) as avg_accuracy_30d,
      AVG(velocity_trend) as avg_velocity_trend,
      AVG(avg_confidence_30d) as avg_confidence_30d
    FROM channel_features
    WHERE date = (SELECT MAX(date) FROM channel_features)
      AND accuracy_30d IS NOT NULL
  `).get() as {
    avg_accuracy_30d: number | null;
    avg_velocity_trend: number | null;
    avg_confidence_30d: number | null;
  } | undefined;

  return {
    avgAccuracy30d: row?.avg_accuracy_30d ?? 0.5,
    avgVelocityTrend: row?.avg_velocity_trend ?? 1.0,
    avgConfidence30d: row?.avg_confidence_30d ?? 0.5,
  };
}

export interface TickerPopulationStats {
  avgBullishRatio30d: number;
  avgMentionVelocity7d: number;
  avgWeightedConfidence30d: number;
  avgHitRate30d: number;
}

/**
 * Get population-level statistics from the latest ticker_aggregations snapshot.
 * Used as priors for cold-start tickers.
 */
export async function getTickerPopulationStats(): Promise<TickerPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(bullish_ratio_30d) as avg_bullish_ratio_30d,
      AVG(mention_velocity_7d) as avg_mention_velocity_7d,
      AVG(weighted_avg_confidence_30d) as avg_weighted_confidence_30d,
      AVG(hit_rate_30d) as avg_hit_rate_30d
    FROM ticker_aggregations
    WHERE date = (SELECT MAX(date) FROM ticker_aggregations)
      AND bullish_ratio_30d IS NOT NULL
  `).get() as {
    avg_bullish_ratio_30d: number | null;
    avg_mention_velocity_7d: number | null;
    avg_weighted_confidence_30d: number | null;
    avg_hit_rate_30d: number | null;
  } | undefined;

  return {
    avgBullishRatio30d: row?.avg_bullish_ratio_30d ?? 0.5,
    avgMentionVelocity7d: row?.avg_mention_velocity_7d ?? 1.0,
    avgWeightedConfidence30d: row?.avg_weighted_confidence_30d ?? 0.5,
    avgHitRate30d: row?.avg_hit_rate_30d ?? 0.5,
  };
}

export interface ChannelPredictionFeatures {
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;
  channelIsNew: boolean;
  channelSampleSize: number;
}

/**
 * Get channel features as of the day BEFORE the mention (no look-ahead).
 * Returns population priors if no recent snapshot exists.
 */
export async function getChannelFeaturesForPrediction(
  channelId: string,
  mentionDate: string
): Promise<ChannelPredictionFeatures> {
  const db = getDatabase();

  // Look up features from day BEFORE mention
  const lookupDate = subtractDays(mentionDate, 1);
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

  // Find closest available snapshot within staleness window
  const row = db.prepare(`
    SELECT
      accuracy_7d, accuracy_30d, accuracy_90d,
      accuracy_trend, velocity_trend, avg_confidence_30d,
      videos_30d, unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ?
      AND date <= ?
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `).get(channelId, lookupDate, minDate) as {
    accuracy_7d: number | null;
    accuracy_30d: number | null;
    accuracy_90d: number | null;
    accuracy_trend: number | null;
    velocity_trend: number | null;
    avg_confidence_30d: number | null;
    videos_30d: number | null;
    unique_tickers_30d: number | null;
  } | undefined;

  // Get sample size for this channel (mature 30d outcomes only)
  const sampleInfo = db.prepare(`
    SELECT COUNT(*) as total
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = 30
      AND date(o.mention_date, '+30 days') <= ?
  `).get(channelId, lookupDate) as { total: number };

  const sampleSize = sampleInfo?.total ?? 0;
  const isNew = !row || sampleSize < MIN_PREDICTIONS_FOR_ESTABLISHED;

  // If no recent snapshot, use population priors
  if (!row) {
    const pop = await getChannelPopulationStats();
    return {
      channelAccuracy7d: pop.avgAccuracy30d,
      channelAccuracy30d: pop.avgAccuracy30d,
      channelAccuracy90d: pop.avgAccuracy30d,
      channelAccuracyTrend: 0,
      channelVelocityTrend: pop.avgVelocityTrend,
      channelAvgConfidence30d: pop.avgConfidence30d,
      channelVideos30d: 0,
      channelUniqueTickers30d: 0,
      channelIsNew: true,
      channelSampleSize: 0,
    };
  }

  return {
    channelAccuracy7d: row.accuracy_7d,
    channelAccuracy30d: row.accuracy_30d,
    channelAccuracy90d: row.accuracy_90d,
    channelAccuracyTrend: row.accuracy_trend,
    channelVelocityTrend: row.velocity_trend,
    channelAvgConfidence30d: row.avg_confidence_30d,
    channelVideos30d: row.videos_30d,
    channelUniqueTickers30d: row.unique_tickers_30d,
    channelIsNew: isNew,
    channelSampleSize: sampleSize,
  };
}

function subtractDays(dateStr: string, days: number): string {
  const date = new Date(dateStr + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().split('T')[0];
}

export interface TickerPredictionFeatures {
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;
  tickerIsNew: boolean;
}

/**
 * Get ticker features as of the day BEFORE the mention (no look-ahead).
 * Returns population priors if no recent snapshot exists.
 */
export async function getTickerFeaturesForPrediction(
  ticker: string,
  mentionDate: string
): Promise<TickerPredictionFeatures> {
  const db = getDatabase();

  const lookupDate = subtractDays(mentionDate, 1);
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

  const row = db.prepare(`
    SELECT
      bullish_ratio_30d, mention_velocity_7d,
      weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d
    FROM ticker_aggregations
    WHERE ticker = ?
      AND date <= ?
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `).get(ticker.toUpperCase(), lookupDate, minDate) as {
    bullish_ratio_30d: number | null;
    mention_velocity_7d: number | null;
    weighted_avg_confidence_30d: number | null;
    hit_rate_30d: number | null;
    unique_channels_30d: number | null;
  } | undefined;

  if (!row) {
    const pop = await getTickerPopulationStats();
    return {
      tickerBullishRatio30d: pop.avgBullishRatio30d,
      tickerMentionVelocity7d: pop.avgMentionVelocity7d,
      tickerWeightedConfidence30d: pop.avgWeightedConfidence30d,
      tickerHitRate30d: pop.avgHitRate30d,
      tickerUniqueChannels30d: 0,
      tickerIsNew: true,
    };
  }

  return {
    tickerBullishRatio30d: row.bullish_ratio_30d,
    tickerMentionVelocity7d: row.mention_velocity_7d,
    tickerWeightedConfidence30d: row.weighted_avg_confidence_30d,
    tickerHitRate30d: row.hit_rate_30d,
    tickerUniqueChannels30d: row.unique_channels_30d,
    tickerIsNew: false,
  };
}

export interface ChannelTickerCrossFeatures {
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
  channelTickerCount: number;
}

/**
 * Get cross features for a specific channel+ticker combination.
 * Applies maturity filter: only counts outcomes where mention_date + window_days <= asOfDate.
 */
export async function getChannelTickerCrossFeatures(
  channelId: string,
  ticker: string,
  asOfDate: string
): Promise<ChannelTickerCrossFeatures> {
  const db = getDatabase();

  // Get counts and hits for all windows with maturity filter
  const results = db.prepare(`
    SELECT
      o.window_days,
      COUNT(*) as count,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND UPPER(m.ticker) = UPPER(?)
      AND o.mention_date < ?
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
    GROUP BY o.window_days
  `).all(channelId, ticker, asOfDate, asOfDate) as Array<{
    window_days: number;
    count: number;
    hits: number;
  }>;

  const byWindow = new Map(results.map(r => [r.window_days, r]));

  function getHitRate(windowDays: number): number | null {
    const data = byWindow.get(windowDays);
    if (!data || data.count < MIN_PREDICTIONS_FOR_ACCURACY) return null;
    return data.hits / data.count;
  }

  // Count unique mentions (not outcomes) to avoid double counting across windows
  const countResult = db.prepare(`
    SELECT COUNT(DISTINCT m.id) as total
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    JOIN outcomes o ON o.mention_id = m.id
    WHERE v.channel_id = ?
      AND UPPER(m.ticker) = UPPER(?)
      AND o.mention_date < ?
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `).get(channelId, ticker, asOfDate, asOfDate) as { total: number } | undefined;

  const totalCount = countResult?.total ?? 0;

  return {
    channelTickerHitRate7d: getHitRate(7),
    channelTickerHitRate30d: getHitRate(30),
    channelTickerHitRate90d: getHitRate(90),
    channelTickerHitRate180d: getHitRate(180),
    channelTickerCount: totalCount,
  };
}

export interface MentionForFeatures {
  mentionId: number;
  ticker: string;
  channelId: string;
  mentionDate: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
}

/**
 * Get mention details needed for feature building.
 */
export async function getMentionForFeatures(mentionId: number): Promise<MentionForFeatures | null> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      m.id as mentionId,
      m.ticker,
      v.channel_id as channelId,
      m.mention_date as mentionDate,
      m.sentiment,
      m.confidence
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE m.id = ?
  `).get(mentionId) as {
    mentionId: number;
    ticker: string;
    channelId: string;
    mentionDate: string;
    sentiment: 'bullish' | 'bearish';
    confidence: number;
  } | undefined;

  return row ?? null;
}

export interface OutcomeForFeatures {
  windowDays: number;
  hit: number;
}

/**
 * Get outcomes for a mention (for populating targets).
 */
export async function getOutcomesForMention(mentionId: number): Promise<OutcomeForFeatures[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT window_days as windowDays, hit
    FROM outcomes
    WHERE mention_id = ?
  `).all(mentionId) as OutcomeForFeatures[];

  return rows;
}

export interface MarketContextFeatures {
  spyReturn7d: number | null;
  spyRealizedVol20d: number | null;
}

/**
 * Get market context features (SPY return and volatility) as of day before mention.
 */
export async function getMarketContextFeatures(
  mentionDate: string
): Promise<MarketContextFeatures> {
  const lookupDate = subtractDays(mentionDate, 1);
  const lookback7d = subtractDays(mentionDate, 8);
  const lookback21d = subtractDays(mentionDate, 22);

  // SPY 7-day return
  const spyPrior = await getPriceAt('SPY', lookback7d);
  const spyCurrent = await getPriceAt('SPY', lookupDate);

  const spyReturn7d = (spyPrior && spyCurrent)
    ? (spyCurrent.price - spyPrior.price) / spyPrior.price
    : null;

  // SPY realized volatility (20-day)
  const spyPrices = await getPriceRange('SPY', lookback21d, lookupDate);

  let spyRealizedVol20d: number | null = null;
  if (spyPrices.length >= MIN_PRICES_FOR_VOLATILITY) {
    const adjCloses = spyPrices.map(p => p.adjClose);
    const returns = calculateDailyReturns(adjCloses);
    const stdDev = standardDeviation(returns);
    spyRealizedVol20d = stdDev * Math.sqrt(252); // Annualize
  }

  return {
    spyReturn7d,
    spyRealizedVol20d,
  };
}

export interface PredictionFeatures {
  mentionId: number;
  ticker: string;
  channelId: string;
  mentionDate: string;

  // Targets (all VALIDATION_WINDOWS)
  hit7d: number | null;
  hit14d: number | null;
  hit30d: number | null;
  hit90d: number | null;
  hit180d: number | null;

  // Channel features
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;

  // Ticker features
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;

  // Mention features
  mentionConfidence: number;
  mentionSentiment: 'bullish' | 'bearish';

  // Cross features
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
  channelTickerCount: number;

  // Temporal features
  dayOfWeek: number;
  isMonday: boolean;
  isFriday: boolean;
  dayOfMonth: number;
  isMonthEnd: boolean;
  isMonthStart: boolean;

  // Market context
  spyReturn7d: number | null;
  spyRealizedVol20d: number | null;

  // Cold-start indicators
  channelIsNew: boolean;
  tickerIsNew: boolean;
  channelSampleSize: number;

  // Metadata
  featuresBuiltAt: string;
}

/**
 * Build complete feature row for a mention.
 */
export async function buildPredictionFeatures(mentionId: number): Promise<PredictionFeatures> {
  const mention = await getMentionForFeatures(mentionId);
  if (!mention) {
    throw new Error(`Mention ${mentionId} not found`);
  }

  const outcomes = await getOutcomesForMention(mentionId);
  const outcomeMap = new Map(outcomes.map(o => [o.windowDays, o.hit]));

  const channelFeatures = await getChannelFeaturesForPrediction(mention.channelId, mention.mentionDate);
  const tickerFeatures = await getTickerFeaturesForPrediction(mention.ticker, mention.mentionDate);
  const crossFeatures = await getChannelTickerCrossFeatures(mention.channelId, mention.ticker, mention.mentionDate);
  const temporalFeatures = getTemporalFeatures(mention.mentionDate);
  const marketFeatures = await getMarketContextFeatures(mention.mentionDate);

  return {
    mentionId: mention.mentionId,
    ticker: mention.ticker,
    channelId: mention.channelId,
    mentionDate: mention.mentionDate,

    // Targets (all VALIDATION_WINDOWS)
    hit7d: outcomeMap.get(7) ?? null,
    hit14d: outcomeMap.get(14) ?? null,
    hit30d: outcomeMap.get(30) ?? null,
    hit90d: outcomeMap.get(90) ?? null,
    hit180d: outcomeMap.get(180) ?? null,

    // Channel features
    channelAccuracy7d: channelFeatures.channelAccuracy7d,
    channelAccuracy30d: channelFeatures.channelAccuracy30d,
    channelAccuracy90d: channelFeatures.channelAccuracy90d,
    channelAccuracyTrend: channelFeatures.channelAccuracyTrend,
    channelVelocityTrend: channelFeatures.channelVelocityTrend,
    channelAvgConfidence30d: channelFeatures.channelAvgConfidence30d,
    channelVideos30d: channelFeatures.channelVideos30d,
    channelUniqueTickers30d: channelFeatures.channelUniqueTickers30d,

    // Ticker features
    tickerBullishRatio30d: tickerFeatures.tickerBullishRatio30d,
    tickerMentionVelocity7d: tickerFeatures.tickerMentionVelocity7d,
    tickerWeightedConfidence30d: tickerFeatures.tickerWeightedConfidence30d,
    tickerHitRate30d: tickerFeatures.tickerHitRate30d,
    tickerUniqueChannels30d: tickerFeatures.tickerUniqueChannels30d,

    // Mention features
    mentionConfidence: mention.confidence,
    mentionSentiment: mention.sentiment,

    // Cross features
    channelTickerHitRate7d: crossFeatures.channelTickerHitRate7d,
    channelTickerHitRate30d: crossFeatures.channelTickerHitRate30d,
    channelTickerHitRate90d: crossFeatures.channelTickerHitRate90d,
    channelTickerHitRate180d: crossFeatures.channelTickerHitRate180d,
    channelTickerCount: crossFeatures.channelTickerCount,

    // Temporal features
    dayOfWeek: temporalFeatures.dayOfWeek,
    isMonday: temporalFeatures.isMonday,
    isFriday: temporalFeatures.isFriday,
    dayOfMonth: temporalFeatures.dayOfMonth,
    isMonthEnd: temporalFeatures.isMonthEnd,
    isMonthStart: temporalFeatures.isMonthStart,

    // Market context
    spyReturn7d: marketFeatures.spyReturn7d,
    spyRealizedVol20d: marketFeatures.spyRealizedVol20d,

    // Cold-start indicators
    channelIsNew: channelFeatures.channelIsNew,
    tickerIsNew: tickerFeatures.tickerIsNew,
    channelSampleSize: channelFeatures.channelSampleSize,

    // Metadata
    featuresBuiltAt: new Date().toISOString(),
  };
}

/**
 * Get all mention IDs that should have features built.
 * Returns all mentions (for full rebuild approach).
 */
export async function getMentionsForFeatureBuild(): Promise<number[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT id FROM mentions
    WHERE mention_date IS NOT NULL
    ORDER BY mention_date DESC
  `).all() as Array<{ id: number }>;

  return rows.map(r => r.id);
}

/**
 * Save or update prediction features.
 */
export async function savePredictionFeatures(features: PredictionFeatures): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO prediction_features (
      mention_id, ticker, channel_id, mention_date,
      hit_7d, hit_14d, hit_30d, hit_90d, hit_180d,
      channel_accuracy_7d, channel_accuracy_30d, channel_accuracy_90d,
      channel_accuracy_trend, channel_velocity_trend, channel_avg_confidence_30d,
      channel_videos_30d, channel_unique_tickers_30d,
      ticker_bullish_ratio_30d, ticker_mention_velocity_7d, ticker_weighted_confidence_30d,
      ticker_hit_rate_30d, ticker_unique_channels_30d,
      mention_confidence, mention_sentiment,
      channel_ticker_hit_rate_7d, channel_ticker_hit_rate_30d,
      channel_ticker_hit_rate_90d, channel_ticker_hit_rate_180d, channel_ticker_count,
      day_of_week, is_monday, is_friday, day_of_month, is_month_end, is_month_start,
      spy_return_7d, spy_realized_vol_20d,
      channel_is_new, ticker_is_new, channel_sample_size,
      features_built_at
    ) VALUES (
      @mentionId, @ticker, @channelId, @mentionDate,
      @hit7d, @hit14d, @hit30d, @hit90d, @hit180d,
      @channelAccuracy7d, @channelAccuracy30d, @channelAccuracy90d,
      @channelAccuracyTrend, @channelVelocityTrend, @channelAvgConfidence30d,
      @channelVideos30d, @channelUniqueTickers30d,
      @tickerBullishRatio30d, @tickerMentionVelocity7d, @tickerWeightedConfidence30d,
      @tickerHitRate30d, @tickerUniqueChannels30d,
      @mentionConfidence, @mentionSentiment,
      @channelTickerHitRate7d, @channelTickerHitRate30d,
      @channelTickerHitRate90d, @channelTickerHitRate180d, @channelTickerCount,
      @dayOfWeek, @isMonday, @isFriday, @dayOfMonth, @isMonthEnd, @isMonthStart,
      @spyReturn7d, @spyRealizedVol20d,
      @channelIsNew, @tickerIsNew, @channelSampleSize,
      @featuresBuiltAt
    )
    ON CONFLICT(mention_id) DO UPDATE SET
      hit_7d = excluded.hit_7d,
      hit_14d = excluded.hit_14d,
      hit_30d = excluded.hit_30d,
      hit_90d = excluded.hit_90d,
      hit_180d = excluded.hit_180d,
      channel_accuracy_7d = excluded.channel_accuracy_7d,
      channel_accuracy_30d = excluded.channel_accuracy_30d,
      channel_accuracy_90d = excluded.channel_accuracy_90d,
      channel_accuracy_trend = excluded.channel_accuracy_trend,
      channel_velocity_trend = excluded.channel_velocity_trend,
      channel_avg_confidence_30d = excluded.channel_avg_confidence_30d,
      channel_videos_30d = excluded.channel_videos_30d,
      channel_unique_tickers_30d = excluded.channel_unique_tickers_30d,
      ticker_bullish_ratio_30d = excluded.ticker_bullish_ratio_30d,
      ticker_mention_velocity_7d = excluded.ticker_mention_velocity_7d,
      ticker_weighted_confidence_30d = excluded.ticker_weighted_confidence_30d,
      ticker_hit_rate_30d = excluded.ticker_hit_rate_30d,
      ticker_unique_channels_30d = excluded.ticker_unique_channels_30d,
      channel_ticker_hit_rate_7d = excluded.channel_ticker_hit_rate_7d,
      channel_ticker_hit_rate_30d = excluded.channel_ticker_hit_rate_30d,
      channel_ticker_hit_rate_90d = excluded.channel_ticker_hit_rate_90d,
      channel_ticker_hit_rate_180d = excluded.channel_ticker_hit_rate_180d,
      channel_ticker_count = excluded.channel_ticker_count,
      spy_return_7d = excluded.spy_return_7d,
      spy_realized_vol_20d = excluded.spy_realized_vol_20d,
      channel_is_new = excluded.channel_is_new,
      ticker_is_new = excluded.ticker_is_new,
      channel_sample_size = excluded.channel_sample_size,
      features_built_at = excluded.features_built_at
  `).run({
    mentionId: features.mentionId,
    ticker: features.ticker,
    channelId: features.channelId,
    mentionDate: features.mentionDate,
    hit7d: features.hit7d,
    hit14d: features.hit14d,
    hit30d: features.hit30d,
    hit90d: features.hit90d,
    hit180d: features.hit180d,
    channelAccuracy7d: features.channelAccuracy7d,
    channelAccuracy30d: features.channelAccuracy30d,
    channelAccuracy90d: features.channelAccuracy90d,
    channelAccuracyTrend: features.channelAccuracyTrend,
    channelVelocityTrend: features.channelVelocityTrend,
    channelAvgConfidence30d: features.channelAvgConfidence30d,
    channelVideos30d: features.channelVideos30d,
    channelUniqueTickers30d: features.channelUniqueTickers30d,
    tickerBullishRatio30d: features.tickerBullishRatio30d,
    tickerMentionVelocity7d: features.tickerMentionVelocity7d,
    tickerWeightedConfidence30d: features.tickerWeightedConfidence30d,
    tickerHitRate30d: features.tickerHitRate30d,
    tickerUniqueChannels30d: features.tickerUniqueChannels30d,
    mentionConfidence: features.mentionConfidence,
    mentionSentiment: features.mentionSentiment,
    channelTickerHitRate7d: features.channelTickerHitRate7d,
    channelTickerHitRate30d: features.channelTickerHitRate30d,
    channelTickerHitRate90d: features.channelTickerHitRate90d,
    channelTickerHitRate180d: features.channelTickerHitRate180d,
    channelTickerCount: features.channelTickerCount,
    dayOfWeek: features.dayOfWeek,
    isMonday: features.isMonday ? 1 : 0,
    isFriday: features.isFriday ? 1 : 0,
    dayOfMonth: features.dayOfMonth,
    isMonthEnd: features.isMonthEnd ? 1 : 0,
    isMonthStart: features.isMonthStart ? 1 : 0,
    spyReturn7d: features.spyReturn7d,
    spyRealizedVol20d: features.spyRealizedVol20d,
    channelIsNew: features.channelIsNew ? 1 : 0,
    tickerIsNew: features.tickerIsNew ? 1 : 0,
    channelSampleSize: features.channelSampleSize,
    featuresBuiltAt: features.featuresBuiltAt,
  });
}

export interface ExportOptions {
  targetWindow: 7 | 30 | 90 | 180;
  outputPath: string;
  minDate?: string;
  maxDate?: string;
  onlyComplete?: boolean;
}

/**
 * Export prediction features to CSV for ML training.
 */
export async function exportTrainingDataset(options: ExportOptions): Promise<number> {
  const db = getDatabase();

  // Runtime validation to prevent SQL injection if called from JS
  const validWindows: readonly number[] = [7, 30, 90, 180];
  if (!validWindows.includes(options.targetWindow)) {
    throw new Error(`Invalid targetWindow: ${options.targetWindow}. Must be one of ${validWindows.join(', ')}`);
  }

  const targetColumn = `hit_${options.targetWindow}d`;

  const conditions: string[] = ['1=1'];
  const params: (string | number)[] = [];

  if (options.onlyComplete) {
    conditions.push(`${targetColumn} IS NOT NULL`);
  }
  if (options.minDate) {
    conditions.push('mention_date >= ?');
    params.push(options.minDate);
  }
  if (options.maxDate) {
    conditions.push('mention_date <= ?');
    params.push(options.maxDate);
  }

  const query = `
    SELECT * FROM prediction_features
    WHERE ${conditions.join(' AND ')}
    ORDER BY mention_date
  `;

  const rows = db.prepare(query).all(...params) as Record<string, unknown>[];

  if (rows.length === 0) {
    fs.writeFileSync(options.outputPath, '');
    return 0;
  }

  // Get column names from first row
  const columns = Object.keys(rows[0]);
  const header = columns.join(',');

  const lines = rows.map(row => {
    return columns.map(col => {
      const val = row[col];
      if (val === null || val === undefined) return '';
      if (typeof val === 'string' && (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r'))) {
        return `"${val.replace(/"/g, '""')}"`;
      }
      return String(val);
    }).join(',');
  });

  const csv = [header, ...lines].join('\n');
  fs.writeFileSync(options.outputPath, csv);

  return rows.length;
}
