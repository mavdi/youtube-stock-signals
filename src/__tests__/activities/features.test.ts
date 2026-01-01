import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { getChannelPopulationStats, getTickerPopulationStats, getChannelFeaturesForPrediction, getTickerFeaturesForPrediction, getChannelTickerCrossFeatures, getMarketContextFeatures, getMentionForFeatures, getOutcomesForMention, buildPredictionFeatures, savePredictionFeatures, getMentionsForFeatureBuild, exportTrainingDataset, type PredictionFeatures } from '../../activities/features.js';

describe('getChannelPopulationStats', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    // Seed channels for foreign key constraints
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-01')`).run();
  });

  afterEach(() => {
    db.close();
  });

  it('should return averages from latest channel_features snapshot', async () => {
    // Insert channel features for different dates
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.60, 1.2, 0.70);

    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 0.50, 0.8, 0.60);

    // Older snapshot (should be ignored)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-13', 0.40, 1.0, 0.50);

    const stats = await getChannelPopulationStats();

    expect(stats.avgAccuracy30d).toBeCloseTo(0.55, 2);      // (0.60 + 0.50) / 2
    expect(stats.avgVelocityTrend).toBeCloseTo(1.0, 2);     // (1.2 + 0.8) / 2
    expect(stats.avgConfidence30d).toBeCloseTo(0.65, 2);    // (0.70 + 0.60) / 2
  });

  it('should return defaults when no data exists', async () => {
    const stats = await getChannelPopulationStats();

    expect(stats.avgAccuracy30d).toBe(0.5);
    expect(stats.avgVelocityTrend).toBe(1.0);
    expect(stats.avgConfidence30d).toBe(0.5);
  });

  it('should exclude null accuracy values from average', async () => {
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.60, 1.0, 0.70);

    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, NULL, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 1.0, 0.60);

    const stats = await getChannelPopulationStats();

    // Only ch1 has accuracy, so average is just 0.60
    expect(stats.avgAccuracy30d).toBeCloseTo(0.60, 2);
  });
});

describe('getTickerPopulationStats', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should return averages from latest ticker_aggregations snapshot', async () => {
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.0, 0.65, 0.55, 5);

    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('NVDA', '2024-06-14', 0.80, 3.0, 0.75, 0.60, 8);

    const stats = await getTickerPopulationStats();

    expect(stats.avgBullishRatio30d).toBeCloseTo(0.75, 2);
    expect(stats.avgMentionVelocity7d).toBeCloseTo(2.5, 2);
    expect(stats.avgWeightedConfidence30d).toBeCloseTo(0.70, 2);
    expect(stats.avgHitRate30d).toBeCloseTo(0.575, 2);
  });

  it('should return defaults when no data exists', async () => {
    const stats = await getTickerPopulationStats();

    expect(stats.avgBullishRatio30d).toBe(0.5);
    expect(stats.avgMentionVelocity7d).toBe(1.0);
    expect(stats.avgWeightedConfidence30d).toBe(0.5);
    expect(stats.avgHitRate30d).toBe(0.5);
  });
});

describe('getChannelFeaturesForPrediction', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    // Insert a channel
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
  });

  afterEach(() => {
    db.close();
  });

  it('should use snapshot from day before mention', async () => {
    // Insert snapshots for June 13, 14, 15
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-13', 0.50, 0.55, 0.52, 0.03, 1.1, 0.60);
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-15', 0.60, 0.65, 0.62, 0.03, 1.3, 0.70);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use June 14 (day before), NOT June 15
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelAccuracyTrend).toBe(0.02);
  });

  it('should fallback to most recent within staleness window', async () => {
    // Only snapshot from 3 days ago
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-11', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use June 11 (within 7-day window)
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelIsNew).toBe(true); // No outcomes yet
  });

  it('should return population priors for stale data', async () => {
    // Snapshot from 10 days ago (beyond 7-day window)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-01', 0.80, 0.85, 0.82, 0.03, 1.5, 0.75);

    // Add another channel with recent data for population stats
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch2', 'Other Channel');
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 0.50, 0.50, 0.50, 0.0, 1.0, 0.50);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use population average (0.50), not stale 85%
    expect(features.channelAccuracy30d).toBeCloseTo(0.50, 2);
    expect(features.channelIsNew).toBe(true);
  });

  it('should set channelIsNew=false when sample size >= 20', async () => {
    // Insert snapshot
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Insert video and 25 mature outcomes
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-01-01');
    for (let i = 0; i < 25; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    expect(features.channelIsNew).toBe(false);
    expect(features.channelSampleSize).toBe(25);
  });
});

describe('getTickerFeaturesForPrediction', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should use snapshot from day before mention', async () => {
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-15', 0.80, 3.0, 0.75, 0.60, 10);

    const features = await getTickerFeaturesForPrediction('AAPL', '2024-06-15');

    // Should use June 14, not June 15
    expect(features.tickerBullishRatio30d).toBe(0.70);
    expect(features.tickerMentionVelocity7d).toBe(2.5);
    expect(features.tickerIsNew).toBe(false);
  });

  it('should return population priors for unknown ticker', async () => {
    // Add some data for population stats
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.60, 2.0, 0.60, 0.50, 5);

    const features = await getTickerFeaturesForPrediction('UNKNOWN', '2024-06-15');

    expect(features.tickerIsNew).toBe(true);
    expect(features.tickerBullishRatio30d).toBeCloseTo(0.60, 2);
  });

  it('should return population priors for stale data', async () => {
    // Snapshot from 10 days ago
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-01', 0.90, 5.0, 0.90, 0.80, 20);

    // Another ticker for population stats
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('NVDA', '2024-06-14', 0.50, 1.0, 0.50, 0.50, 5);

    const features = await getTickerFeaturesForPrediction('AAPL', '2024-06-15');

    expect(features.tickerIsNew).toBe(true);
    expect(features.tickerBullishRatio30d).toBeCloseTo(0.50, 2);
  });
});

describe('getChannelTickerCrossFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-01-01');
  });

  afterEach(() => {
    db.close();
  });

  it('should calculate hit rates per window with sufficient samples', async () => {
    // Insert 25 mentions with outcomes
    for (let i = 0; i < 25; i++) {
      const mentionDate = `2024-03-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, mentionDate);

      // 7d: 20 hits (80%)
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 7, i < 20 ? 1 : 0, 0.05, 'validated', mentionDate, mentionDate);

      // 30d: 15 hits (60%)
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, i < 15 ? 1 : 0, 0.05, 'validated', mentionDate, mentionDate);
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerHitRate7d).toBeCloseTo(0.80, 2);
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.60, 2);
    expect(features.channelTickerCount).toBe(25);
  });

  it('should return null for windows with insufficient samples', async () => {
    // Only 10 mentions
    for (let i = 0; i < 10; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerHitRate30d).toBeNull(); // < 20 samples
    expect(features.channelTickerCount).toBe(10);
  });

  it('should only count mature outcomes', async () => {
    // 20 mature outcomes (from March)
    for (let i = 0; i < 20; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    // 10 immature outcomes (from June - not mature by June 15)
    for (let i = 20; i < 30; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 0, 0.05, 'validated', '2024-06-01', '2024-07-01');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    // Should only count the 20 mature outcomes
    expect(features.channelTickerCount).toBe(20);
    expect(features.channelTickerHitRate30d).toBeCloseTo(1.0, 2); // 20/20
  });

  it('should not count outcomes from after asOfDate', async () => {
    // Outcomes with mention_date AFTER asOfDate
    for (let i = 0; i < 25; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-07-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-07-01', '2024-07-31');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerCount).toBe(0);
    expect(features.channelTickerHitRate30d).toBeNull();
  });
});

describe('getMarketContextFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should calculate SPY 7-day return', async () => {
    // Insert SPY prices
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-07', 500);
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-14', 510);

    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyReturn7d).toBeCloseTo(0.02, 4); // (510-500)/500 = 2%
  });

  it('should calculate SPY realized volatility', async () => {
    // Insert 25 days of SPY prices
    const basePrice = 500;
    for (let i = 0; i < 25; i++) {
      const date = `2024-06-${String(i + 1).padStart(2, '0')}`;
      const price = basePrice + (i % 2 === 0 ? 5 : -5); // Alternating +/- 1%
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', date, price);
    }

    const features = await getMarketContextFeatures('2024-06-25');

    expect(features.spyRealizedVol20d).toBeGreaterThan(0);
    expect(features.spyRealizedVol20d).toBeLessThan(0.5); // Should be annualized
  });

  it('should return null with insufficient prices for volatility', async () => {
    // Only 5 prices
    for (let i = 0; i < 5; i++) {
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', `2024-06-${String(10 + i).padStart(2, '0')}`, 500);
    }

    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyRealizedVol20d).toBeNull();
  });

  it('should return null for SPY return with missing prices', async () => {
    // No SPY prices
    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyReturn7d).toBeNull();
  });
});

describe('getMentionForFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return mention with channel_id and mention_date', async () => {
    const mention = await getMentionForFeatures(1);

    expect(mention).not.toBeNull();
    expect(mention!.mentionId).toBe(1);
    expect(mention!.ticker).toBe('AAPL');
    expect(mention!.channelId).toBe('ch1');
    expect(mention!.mentionDate).toBe('2024-06-15');
    expect(mention!.sentiment).toBe('bullish');
    expect(mention!.confidence).toBe(0.85);
  });

  it('should return null for non-existent mention', async () => {
    const mention = await getMentionForFeatures(999);
    expect(mention).toBeNull();
  });
});

describe('getOutcomesForMention', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return all outcomes for a mention', async () => {
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 7, 1, 0.05, 'validated', '2024-06-15', '2024-06-22');
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 30, 0, 0.05, 'validated', '2024-06-15', '2024-07-15');

    const outcomes = await getOutcomesForMention(1);

    expect(outcomes).toHaveLength(2);
    expect(outcomes.find(o => o.windowDays === 7)?.hit).toBe(1);
    expect(outcomes.find(o => o.windowDays === 30)?.hit).toBe(0);
  });

  it('should return empty array for mention with no outcomes', async () => {
    const outcomes = await getOutcomesForMention(1);
    expect(outcomes).toEqual([]);
  });
});

describe('buildPredictionFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');

    // Setup channel, video, mention
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');

    // Setup channel features (day before)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Setup ticker aggregations (day before)
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    // Setup SPY prices for market context
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-07', 500);
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-14', 510);
  });

  afterEach(() => {
    db.close();
  });

  it('should build complete feature row', async () => {
    const features = await buildPredictionFeatures(1);

    // Core identifiers
    expect(features.mentionId).toBe(1);
    expect(features.ticker).toBe('AAPL');
    expect(features.channelId).toBe('ch1');
    expect(features.mentionDate).toBe('2024-06-15');

    // Channel features (from day before)
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelAccuracyTrend).toBe(0.02);

    // Ticker features (from day before)
    expect(features.tickerBullishRatio30d).toBe(0.70);

    // Mention features
    expect(features.mentionConfidence).toBe(0.85);
    expect(features.mentionSentiment).toBe('bullish');

    // Temporal features (June 15, 2024 is a Saturday)
    expect(features.dayOfWeek).toBe(6);
    expect(features.isMonday).toBe(false);
    expect(features.isFriday).toBe(false);

    // Market context
    expect(features.spyReturn7d).toBeCloseTo(0.02, 4);

    // Cold-start
    expect(features.channelIsNew).toBe(true); // No outcomes yet
    expect(features.tickerIsNew).toBe(false);

    // Targets (no outcomes yet)
    expect(features.hit7d).toBeNull();
    expect(features.hit30d).toBeNull();

    // Metadata
    expect(features.featuresBuiltAt).toBeDefined();
  });

  it('should include outcomes as targets when available', async () => {
    // Add outcomes
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 7, 1, 0.05, 'validated', '2024-06-15', '2024-06-22');
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 30, 0, 0.05, 'validated', '2024-06-15', '2024-07-15');

    const features = await buildPredictionFeatures(1);

    expect(features.hit7d).toBe(1);
    expect(features.hit30d).toBe(0);
    expect(features.hit90d).toBeNull();
    expect(features.hit180d).toBeNull();
  });

  it('should throw for non-existent mention', async () => {
    await expect(buildPredictionFeatures(999)).rejects.toThrow('Mention 999 not found');
  });
});

describe('savePredictionFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  const sampleFeatures: PredictionFeatures = {
    mentionId: 1,
    ticker: 'AAPL',
    channelId: 'ch1',
    mentionDate: '2024-06-15',
    hit7d: 1,
    hit14d: null,
    hit30d: null,
    hit90d: null,
    hit180d: null,
    channelAccuracy7d: 0.55,
    channelAccuracy30d: 0.60,
    channelAccuracy90d: 0.58,
    channelAccuracyTrend: 0.02,
    channelVelocityTrend: 1.2,
    channelAvgConfidence30d: 0.65,
    channelVideos30d: 20,
    channelUniqueTickers30d: 10,
    tickerBullishRatio30d: 0.70,
    tickerMentionVelocity7d: 2.5,
    tickerWeightedConfidence30d: 0.65,
    tickerHitRate30d: 0.55,
    tickerUniqueChannels30d: 8,
    mentionConfidence: 0.85,
    mentionSentiment: 'bullish',
    channelTickerHitRate7d: null,
    channelTickerHitRate30d: null,
    channelTickerHitRate90d: null,
    channelTickerHitRate180d: null,
    channelTickerCount: 5,
    dayOfWeek: 6,
    isMonday: false,
    isFriday: false,
    dayOfMonth: 15,
    isMonthEnd: false,
    isMonthStart: false,
    spyReturn7d: 0.02,
    spyRealizedVol20d: 0.15,
    channelIsNew: true,
    tickerIsNew: false,
    channelSampleSize: 10,
    featuresBuiltAt: '2024-06-15T12:00:00Z',
  };

  it('should insert new feature row', async () => {
    await savePredictionFeatures(sampleFeatures);

    const row = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 1`).get() as any;

    expect(row).not.toBeNull();
    expect(row.ticker).toBe('AAPL');
    expect(row.channel_accuracy_30d).toBe(0.60);
    expect(row.hit_7d).toBe(1);
    expect(row.hit_30d).toBeNull();
  });

  it('should upsert existing feature row', async () => {
    await savePredictionFeatures(sampleFeatures);

    const updated = { ...sampleFeatures, hit30d: 0, channelAccuracy30d: 0.65 };
    await savePredictionFeatures(updated);

    const rows = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 1`).all();
    expect(rows).toHaveLength(1);

    const row = rows[0] as any;
    expect(row.hit_30d).toBe(0);
    expect(row.channel_accuracy_30d).toBe(0.65);
  });
});

describe('getMentionsForFeatureBuild', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return mention IDs that need features built', async () => {
    // Insert mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(2, 'v1', 'NVDA', 'bearish', 0.7, '2024-06-15');

    const mentionIds = await getMentionsForFeatureBuild();

    expect(mentionIds).toContain(1);
    expect(mentionIds).toContain(2);
  });

  it('should include mentions that already have features (for rebuild)', async () => {
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');

    // Insert existing features
    db.prepare(`
      INSERT INTO prediction_features (mention_id, ticker, channel_id, mention_date, mention_confidence, mention_sentiment, features_built_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(1, 'AAPL', 'ch1', '2024-06-15', 0.8, 'bullish');

    const mentionIds = await getMentionsForFeatureBuild();

    // Should still include it for rebuild
    expect(mentionIds).toContain(1);
  });

  it('should return empty array when no mentions exist', async () => {
    const mentionIds = await getMentionsForFeatureBuild();
    expect(mentionIds).toEqual([]);
  });
});

describe('exportTrainingDataset', () => {
  let db: Database.Database;
  let tempDir: string;

  beforeEach(() => {
    db = initDatabase(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-test-'));

    // Setup test data
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');

    // Insert feature row
    db.prepare(`
      INSERT INTO prediction_features (
        mention_id, ticker, channel_id, mention_date,
        hit_7d, hit_30d, mention_confidence, mention_sentiment,
        channel_is_new, ticker_is_new, channel_sample_size, features_built_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(1, 'AAPL', 'ch1', '2024-06-15', 1, 0, 0.8, 'bullish', 0, 0, 25);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true });
  });

  it('should export features to CSV', async () => {
    const outputPath = path.join(tempDir, 'features.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
    });

    expect(count).toBe(1);
    expect(fs.existsSync(outputPath)).toBe(true);

    const content = fs.readFileSync(outputPath, 'utf-8');
    expect(content).toContain('mention_id');
    expect(content).toContain('AAPL');
  });

  it('should filter by onlyComplete', async () => {
    // Add another feature row with null target
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(2, 'v1', 'NVDA', 'bearish', 0.7, '2024-06-16');
    db.prepare(`
      INSERT INTO prediction_features (
        mention_id, ticker, channel_id, mention_date,
        hit_7d, hit_30d, mention_confidence, mention_sentiment,
        channel_is_new, ticker_is_new, channel_sample_size, features_built_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(2, 'NVDA', 'ch1', '2024-06-16', null, null, 0.7, 'bearish', 1, 1, 0);

    const outputPath = path.join(tempDir, 'features-complete.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
      onlyComplete: true,
    });

    expect(count).toBe(1); // Only the one with hit_30d not null
  });

  it('should filter by date range', async () => {
    const outputPath = path.join(tempDir, 'features-range.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
      minDate: '2024-06-01',
      maxDate: '2024-06-14',
    });

    expect(count).toBe(0); // Our mention is on 2024-06-15
  });
});
