// src/activities/aggregations.ts
import { getDatabase } from '../lib/db.js';
import {
  calculateSmoothedAccuracy,
  calculateVelocityMetrics,
  calculateAccuracyTrend,
  calculateWeightedConfidence,
  type SmoothedAccuracy
} from '../lib/aggregations.js';
import { addDays } from '../lib/scoring.js';

export interface ChannelInfo {
  id: string;
  name: string;
}

/**
 * Get all channels from the database.
 */
export async function getAllChannels(): Promise<ChannelInfo[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT id, name FROM channels ORDER BY added_at
  `).all() as ChannelInfo[];

  return rows;
}

export interface AccuracyResult {
  total: number;
  hits: number;
  hitRate: SmoothedAccuracy;
}

/**
 * Get channel accuracy for a specific window with maturity filter.
 *
 * CRITICAL: Only includes outcomes that were KNOWN (mature) by the snapshot date.
 * An outcome is mature when: mention_date + window_days <= snapshot_date
 */
export async function getChannelAccuracy(
  channelId: string,
  snapshotDate: string,
  windowDays: number,
  populationMean: number = 0.5
): Promise<AccuracyResult> {
  const db = getDatabase();

  const result = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = ?
      AND o.mention_date <= ?
      -- CRITICAL: Only include outcomes that were KNOWN by snapshot date
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `).get(channelId, windowDays, snapshotDate, snapshotDate) as { total: number; hits: number | null };

  const total = result.total ?? 0;
  const hits = result.hits ?? 0;

  return {
    total,
    hits,
    hitRate: calculateSmoothedAccuracy(hits, total, populationMean),
  };
}

export interface TickerMentionWithAccuracy {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
  channelId: string;
  channelAccuracy: SmoothedAccuracy;
}

/**
 * Get mentions for a ticker with their source channel's accuracy.
 */
export async function getTickerMentionsWithChannelAccuracy(
  ticker: string,
  snapshotDate: string,
  lookbackDays: number,
  windowDays: number
): Promise<TickerMentionWithAccuracy[]> {
  const db = getDatabase();
  const lookbackStart = addDays(snapshotDate, -lookbackDays);

  // Get mentions
  const mentions = db.prepare(`
    SELECT
      m.id as mentionId,
      m.ticker,
      m.sentiment,
      m.confidence,
      v.channel_id as channelId
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE m.ticker = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `).all(ticker, lookbackStart, snapshotDate) as {
    mentionId: number;
    ticker: string;
    sentiment: 'bullish' | 'bearish';
    confidence: number;
    channelId: string;
  }[];

  // Get unique channel IDs
  const channelIds = [...new Set(mentions.map(m => m.channelId))];

  // Calculate accuracy for each channel
  const channelAccuracies = new Map<string, SmoothedAccuracy>();
  for (const channelId of channelIds) {
    const accuracy = await getChannelAccuracy(channelId, snapshotDate, windowDays);
    channelAccuracies.set(channelId, accuracy.hitRate);
  }

  // Combine mentions with channel accuracy
  return mentions.map(m => ({
    ...m,
    channelAccuracy: channelAccuracies.get(m.channelId)!,
  }));
}

/**
 * Get tickers with mentions in the last 90 days.
 */
export async function getActiveTickers(date: string): Promise<string[]> {
  const db = getDatabase();
  const cutoff = addDays(date, -90);

  const rows = db.prepare(`
    SELECT DISTINCT m.ticker
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE date(v.published_at) >= ?
  `).all(cutoff) as { ticker: string }[];

  return rows.map(r => r.ticker);
}

export interface ChannelFeaturesRow {
  channelId: string;
  date: string;
  accuracy7d: number | null;
  accuracy30d: number | null;
  accuracy90d: number | null;
  accuracy180d: number | null;
  accuracyTrend: number | null;
  videos7d: number;
  videos30d: number;
  videosPerDay7d: number | null;
  videosPerDay30d: number | null;
  velocityTrend: number | null;
  mentionsPerVideo7d: number | null;
  mentionsPerVideo30d: number | null;
  avgConfidence7d: number | null;
  avgConfidence30d: number | null;
  confidenceAccuracyCorr30d: number | null;
  accuracyStddev30d: number | null;
  sentimentRatio7d: number | null;
  uniqueTickers7d: number;
  uniqueTickers30d: number;
}

export interface TickerAggregationRow {
  ticker: string;
  date: string;
  mentionCount7d: number;
  mentionCount30d: number;
  mentionVelocity7d: number | null;
  bullishRatio7d: number | null;
  bullishRatio30d: number | null;
  avgConfidence7d: number | null;
  avgConfidence30d: number | null;
  weightedAvgConfidence7d: number | null;
  weightedAvgConfidence30d: number | null;
  hitRate7d: number | null;
  hitRate30d: number | null;
  uniqueChannels7d: number;
  uniqueChannels30d: number;
}

/**
 * Save channel features snapshot.
 */
export async function saveChannelFeatures(features: ChannelFeaturesRow): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO channel_features (
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d, accuracy_trend,
      videos_7d, videos_30d,
      videos_per_day_7d, videos_per_day_30d, velocity_trend,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, avg_confidence_30d,
      confidence_accuracy_corr_30d, accuracy_stddev_30d,
      sentiment_ratio_7d,
      unique_tickers_7d, unique_tickers_30d
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_id, date) DO UPDATE SET
      accuracy_7d = excluded.accuracy_7d,
      accuracy_30d = excluded.accuracy_30d,
      accuracy_90d = excluded.accuracy_90d,
      accuracy_180d = excluded.accuracy_180d,
      accuracy_trend = excluded.accuracy_trend,
      videos_7d = excluded.videos_7d,
      videos_30d = excluded.videos_30d,
      videos_per_day_7d = excluded.videos_per_day_7d,
      videos_per_day_30d = excluded.videos_per_day_30d,
      velocity_trend = excluded.velocity_trend,
      mentions_per_video_7d = excluded.mentions_per_video_7d,
      mentions_per_video_30d = excluded.mentions_per_video_30d,
      avg_confidence_7d = excluded.avg_confidence_7d,
      avg_confidence_30d = excluded.avg_confidence_30d,
      confidence_accuracy_corr_30d = excluded.confidence_accuracy_corr_30d,
      accuracy_stddev_30d = excluded.accuracy_stddev_30d,
      sentiment_ratio_7d = excluded.sentiment_ratio_7d,
      unique_tickers_7d = excluded.unique_tickers_7d,
      unique_tickers_30d = excluded.unique_tickers_30d
  `).run(
    features.channelId, features.date,
    features.accuracy7d, features.accuracy30d, features.accuracy90d, features.accuracy180d, features.accuracyTrend,
    features.videos7d, features.videos30d,
    features.videosPerDay7d, features.videosPerDay30d, features.velocityTrend,
    features.mentionsPerVideo7d, features.mentionsPerVideo30d,
    features.avgConfidence7d, features.avgConfidence30d,
    features.confidenceAccuracyCorr30d, features.accuracyStddev30d,
    features.sentimentRatio7d,
    features.uniqueTickers7d, features.uniqueTickers30d
  );
}

/**
 * Save ticker aggregation snapshot.
 */
export async function saveTickerAggregation(agg: TickerAggregationRow): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO ticker_aggregations (
      ticker, date,
      mention_count_7d, mention_count_30d, mention_velocity_7d,
      bullish_ratio_7d, bullish_ratio_30d,
      avg_confidence_7d, avg_confidence_30d,
      weighted_avg_confidence_7d, weighted_avg_confidence_30d,
      hit_rate_7d, hit_rate_30d,
      unique_channels_7d, unique_channels_30d
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticker, date) DO UPDATE SET
      mention_count_7d = excluded.mention_count_7d,
      mention_count_30d = excluded.mention_count_30d,
      mention_velocity_7d = excluded.mention_velocity_7d,
      bullish_ratio_7d = excluded.bullish_ratio_7d,
      bullish_ratio_30d = excluded.bullish_ratio_30d,
      avg_confidence_7d = excluded.avg_confidence_7d,
      avg_confidence_30d = excluded.avg_confidence_30d,
      weighted_avg_confidence_7d = excluded.weighted_avg_confidence_7d,
      weighted_avg_confidence_30d = excluded.weighted_avg_confidence_30d,
      hit_rate_7d = excluded.hit_rate_7d,
      hit_rate_30d = excluded.hit_rate_30d,
      unique_channels_7d = excluded.unique_channels_7d,
      unique_channels_30d = excluded.unique_channels_30d
  `).run(
    agg.ticker, agg.date,
    agg.mentionCount7d, agg.mentionCount30d, agg.mentionVelocity7d,
    agg.bullishRatio7d, agg.bullishRatio30d,
    agg.avgConfidence7d, agg.avgConfidence30d,
    agg.weightedAvgConfidence7d, agg.weightedAvgConfidence30d,
    agg.hitRate7d, agg.hitRate30d,
    agg.uniqueChannels7d, agg.uniqueChannels30d
  );
}

/**
 * Get video count for a channel in a given time window.
 */
export function getVideoCount(channelId: string, date: string, days: number): number {
  const db = getDatabase();
  const start = addDays(date, -days);
  const result = db.prepare(`
    SELECT COUNT(*) as count
    FROM videos
    WHERE channel_id = ?
      AND date(published_at) >= ?
      AND date(published_at) <= ?
  `).get(channelId, start, date) as { count: number };
  return result.count;
}

interface MentionStats {
  totalMentions: number;
  avgConfidence: number | null;
  bullishRatio: number | null;
  uniqueTickers: number;
}

/**
 * Get mention statistics for a channel in a given time window.
 */
export function getMentionStats(channelId: string, date: string, days: number): MentionStats {
  const db = getDatabase();
  const start = addDays(date, -days);
  const result = db.prepare(`
    SELECT
      COUNT(*) as total,
      AVG(m.confidence) as avgConfidence,
      SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) as bullishCount,
      COUNT(DISTINCT m.ticker) as uniqueTickers
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `).get(channelId, start, date) as {
    total: number;
    avgConfidence: number | null;
    bullishCount: number;
    uniqueTickers: number;
  };

  return {
    totalMentions: result.total,
    avgConfidence: result.avgConfidence,
    bullishRatio: result.total > 0 ? result.bullishCount / result.total : null,
    uniqueTickers: result.uniqueTickers,
  };
}

/**
 * Calculate all channel features for a given date.
 */
export async function calculateChannelFeatures(
  channelId: string,
  date: string
): Promise<ChannelFeaturesRow> {
  // Get video counts
  const videos7d = getVideoCount(channelId, date, 7);
  const videos30d = getVideoCount(channelId, date, 30);

  // Calculate velocity metrics
  const velocity = calculateVelocityMetrics(videos7d, videos30d);

  // Get accuracy for each window
  const acc7d = await getChannelAccuracy(channelId, date, 7);
  const acc30d = await getChannelAccuracy(channelId, date, 30);
  const acc90d = await getChannelAccuracy(channelId, date, 90);
  const acc180d = await getChannelAccuracy(channelId, date, 180);

  // Calculate accuracy trend
  const accuracyTrend = calculateAccuracyTrend(
    acc30d.hitRate.smoothed,
    acc90d.hitRate.smoothed
  );

  // Get mention stats
  const mentionStats7d = getMentionStats(channelId, date, 7);
  const mentionStats30d = getMentionStats(channelId, date, 30);

  return {
    channelId,
    date,
    accuracy7d: acc7d.hitRate.smoothed,
    accuracy30d: acc30d.hitRate.smoothed,
    accuracy90d: acc90d.hitRate.smoothed,
    accuracy180d: acc180d.hitRate.smoothed,
    accuracyTrend,
    videos7d,
    videos30d,
    videosPerDay7d: velocity.videosPerDay7d,
    videosPerDay30d: velocity.videosPerDay30d,
    velocityTrend: velocity.velocityTrend,
    mentionsPerVideo7d: videos7d > 0 ? mentionStats7d.totalMentions / videos7d : null,
    mentionsPerVideo30d: videos30d > 0 ? mentionStats30d.totalMentions / videos30d : null,
    avgConfidence7d: mentionStats7d.avgConfidence,
    avgConfidence30d: mentionStats30d.avgConfidence,
    confidenceAccuracyCorr30d: null, // TODO: Calculate correlation if needed
    accuracyStddev30d: null, // TODO: Calculate stddev if needed
    sentimentRatio7d: mentionStats7d.bullishRatio,
    uniqueTickers7d: mentionStats7d.uniqueTickers,
    uniqueTickers30d: mentionStats30d.uniqueTickers,
  };
}

interface TickerStats {
  avgConfidence: number | null;
  bullishRatio: number | null;
  uniqueChannels: number;
}

function calculateTickerStats(mentions: TickerMentionWithAccuracy[]): TickerStats {
  if (mentions.length === 0) {
    return { avgConfidence: null, bullishRatio: null, uniqueChannels: 0 };
  }

  const avgConfidence = mentions.reduce((sum, m) => sum + m.confidence, 0) / mentions.length;
  const bullishCount = mentions.filter(m => m.sentiment === 'bullish').length;
  const bullishRatio = bullishCount / mentions.length;
  const uniqueChannels = new Set(mentions.map(m => m.channelId)).size;

  return { avgConfidence, bullishRatio, uniqueChannels };
}

/**
 * Calculate all ticker aggregation metrics for a given date.
 */
export async function calculateTickerAggregation(
  ticker: string,
  date: string
): Promise<TickerAggregationRow> {
  // Get mentions with channel accuracy for 7d and 30d
  const mentions7d = await getTickerMentionsWithChannelAccuracy(ticker, date, 7, 30);
  const mentions30d = await getTickerMentionsWithChannelAccuracy(ticker, date, 30, 30);

  // Calculate basic stats
  const stats7d = calculateTickerStats(mentions7d);
  const stats30d = calculateTickerStats(mentions30d);

  // Calculate weighted confidence
  const mentionsForWeighting7d = mentions7d.map(m => ({
    confidence: m.confidence,
    channelAccuracy: m.channelAccuracy,
  }));
  const mentionsForWeighting30d = mentions30d.map(m => ({
    confidence: m.confidence,
    channelAccuracy: m.channelAccuracy,
  }));

  return {
    ticker,
    date,
    mentionCount7d: mentions7d.length,
    mentionCount30d: mentions30d.length,
    mentionVelocity7d: mentions7d.length / 7,
    bullishRatio7d: stats7d.bullishRatio,
    bullishRatio30d: stats30d.bullishRatio,
    avgConfidence7d: stats7d.avgConfidence,
    avgConfidence30d: stats30d.avgConfidence,
    weightedAvgConfidence7d: calculateWeightedConfidence(mentionsForWeighting7d),
    weightedAvgConfidence30d: calculateWeightedConfidence(mentionsForWeighting30d),
    hitRate7d: null, // Would need ticker-level outcomes
    hitRate30d: null,
    uniqueChannels7d: stats7d.uniqueChannels,
    uniqueChannels30d: stats30d.uniqueChannels,
  };
}
