import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { initDatabase, getDatabase } from '../../lib/db.js';
import {
  buildPredictionFeatures,
  savePredictionFeatures,
  getChannelFeaturesForPrediction,
  getTickerFeaturesForPrediction,
  getChannelTickerCrossFeatures,
  getMentionsForFeatureBuild,
  getChannelPopulationStats,
} from '../../activities/features.js';

describe('Feature Engineering Integration', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');

    // Setup comprehensive test data
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');

    // Insert 30 historical mentions with outcomes (for established channel)
    for (let i = 0; i < 30; i++) {
      const mentionDate = `2024-03-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, mentionDate);
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, i % 2, 0.05, 'validated', mentionDate, mentionDate);
    }

    // Insert current mention to build features for
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(100, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');

    // Insert channel features (day before)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Insert ticker aggregations (day before)
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    // Insert SPY prices for market context (need 22+ days before June 15 for volatility)
    // Insert May 20 - June 25 for full coverage
    const startDate = new Date('2024-05-20T12:00:00Z');
    for (let i = 0; i < 37; i++) {
      const date = new Date(startDate);
      date.setUTCDate(date.getUTCDate() + i);
      const dateStr = date.toISOString().split('T')[0];
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', dateStr, 500 + i);
    }
  });

  afterEach(() => {
    db.close();
  });

  it('should build complete features with no look-ahead bias', async () => {
    const features = await buildPredictionFeatures(100);

    // Verify core identifiers
    expect(features.mentionId).toBe(100);
    expect(features.mentionDate).toBe('2024-06-15');
    expect(features.ticker).toBe('AAPL');
    expect(features.channelId).toBe('ch1');

    // Verify channel features are from day before (June 14)
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelAccuracy7d).toBe(0.55);
    expect(features.channelAccuracy90d).toBe(0.58);

    // Verify ticker features are from day before
    expect(features.tickerBullishRatio30d).toBe(0.70);
    expect(features.tickerMentionVelocity7d).toBe(2.5);
    expect(features.tickerWeightedConfidence30d).toBe(0.65);

    // Verify cross features use only mature outcomes
    expect(features.channelTickerCount).toBe(30);
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.50, 2); // 15/30

    // Verify cold-start flag (30 outcomes >= 20 threshold)
    expect(features.channelIsNew).toBe(false);
    expect(features.channelSampleSize).toBe(30);
  });

  it('should save and reload features correctly', async () => {
    const features = await buildPredictionFeatures(100);
    await savePredictionFeatures(features);

    // Reload from database
    const row = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 100`).get() as Record<string, unknown>;

    expect(row.ticker).toBe('AAPL');
    expect(row.channel_accuracy_30d).toBe(0.60);
    expect(row.channel_is_new).toBe(0); // false stored as 0
    expect(row.channel_sample_size).toBe(30);
    expect(row.ticker_bullish_ratio_30d).toBe(0.70);
    expect(row.mention_confidence).toBe(0.85);
    expect(row.mention_sentiment).toBe('bullish');
  });

  it('should handle cold-start channels correctly', async () => {
    // Create new channel with no history
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch-new', 'New Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v-new', 'ch-new', 'New Video', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(200, 'v-new', 'NVDA', 'bearish', 0.7, '2024-06-15');

    const features = await buildPredictionFeatures(200);

    expect(features.channelIsNew).toBe(true);
    expect(features.channelSampleSize).toBe(0);
    // Should use population priors (from ch1's data)
    expect(features.channelAccuracy30d).toBeCloseTo(0.60, 2);
  });

  it('should verify features prevent look-ahead bias in cross features', async () => {
    // Add a mention from the FUTURE (June 16, after our target mention on June 15)
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(101, 'v1', 'AAPL', 'bullish', 0.9, '2024-06-16');
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(101, 30, 1, 0.05, 'validated', '2024-06-16', '2024-07-16');

    // Build features for mention 100 (June 15)
    const features = await buildPredictionFeatures(100);

    // Cross features should NOT include the future mention
    // Original 30 mentions from March
    expect(features.channelTickerCount).toBe(30);
    // Hit rate should remain 50% (15/30), not affected by future hit
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.50, 2);
  });

  it('should verify immature outcomes are excluded from cross features', async () => {
    // Add mention from May with 30d window that matures in June but AFTER June 15
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(102, 'v1', 'AAPL', 'bullish', 0.9, '2024-05-20');
    // Window matures June 19 - after our asOfDate of June 15
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(102, 30, 1, 0.05, 'validated', '2024-05-20', '2024-06-19');

    // Build features for mention 100 (June 15)
    const features = await buildPredictionFeatures(100);

    // Should only count the 30 mature outcomes from March, not the May mention
    expect(features.channelTickerCount).toBe(30);
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.50, 2);
  });

  it('should correctly populate temporal features', async () => {
    const features = await buildPredictionFeatures(100);

    // June 15, 2024 is a Saturday (dayOfWeek = 6)
    expect(features.dayOfWeek).toBe(6);
    expect(features.isMonday).toBe(false);
    expect(features.isFriday).toBe(false);
    expect(features.dayOfMonth).toBe(15);
    expect(features.isMonthEnd).toBe(false);
    expect(features.isMonthStart).toBe(false);
  });

  it('should include market context features', async () => {
    const features = await buildPredictionFeatures(100);

    // SPY return should be calculated from 7 days prior
    expect(features.spyReturn7d).toBeDefined();
    expect(features.spyReturn7d).not.toBeNull();

    // Volatility should be calculated from 20+ days of prices
    expect(features.spyRealizedVol20d).toBeDefined();
    expect(features.spyRealizedVol20d).not.toBeNull();
  });

  it('should handle complete end-to-end pipeline: seed -> build -> save -> verify', async () => {
    // Get all mentions for feature build
    const mentionIds = await getMentionsForFeatureBuild();
    expect(mentionIds.length).toBeGreaterThan(0);

    // Build and save features for each mention
    let builtCount = 0;
    for (const mentionId of mentionIds) {
      try {
        const features = await buildPredictionFeatures(mentionId);
        await savePredictionFeatures(features);
        builtCount++;
      } catch {
        // Some mentions may fail due to missing data in test setup
      }
    }

    expect(builtCount).toBeGreaterThan(0);

    // Verify features were saved
    const savedCount = db.prepare(`SELECT COUNT(*) as count FROM prediction_features`).get() as { count: number };
    expect(savedCount.count).toBe(builtCount);

    // Verify specific feature row
    const row = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 100`).get() as Record<string, unknown> | undefined;
    expect(row).toBeDefined();
    expect(row?.ticker).toBe('AAPL');
  });

  it('should handle population priors with multiple channels', async () => {
    // Add a second established channel with different accuracy
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch2', 'Second Channel');
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3, 15, 2, 8)
    `).run('ch2', '2024-06-14', 0.45, 0.50, 0.48, 0.01, 0.9, 0.55);

    // Get population stats
    const popStats = await getChannelPopulationStats();

    // Should average both channels
    expect(popStats.avgAccuracy30d).toBeCloseTo(0.55, 2); // (0.60 + 0.50) / 2
    expect(popStats.avgVelocityTrend).toBeCloseTo(1.05, 2); // (1.2 + 0.9) / 2
    expect(popStats.avgConfidence30d).toBeCloseTo(0.60, 2); // (0.65 + 0.55) / 2
  });

  it('should handle ticker with no aggregation data (cold-start ticker)', async () => {
    // Create mention for unknown ticker
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(300, 'v1', 'UNKNOWN', 'bullish', 0.75, '2024-06-15');

    const features = await buildPredictionFeatures(300);

    expect(features.tickerIsNew).toBe(true);
    // Should use population priors from AAPL's data
    expect(features.tickerBullishRatio30d).toBeCloseTo(0.70, 2);
  });

  it('should return correct features when feature snapshot is slightly stale', async () => {
    // Remove the June 14 snapshot and add one from June 11 (within 7-day staleness window)
    db.prepare(`DELETE FROM channel_features WHERE channel_id = 'ch1' AND date = '2024-06-14'`).run();
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 4, 18, 2, 9)
    `).run('ch1', '2024-06-11', 0.52, 0.57, 0.55, 0.015, 1.1, 0.62);

    const channelFeatures = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use the June 11 snapshot (within staleness window)
    expect(channelFeatures.channelAccuracy30d).toBe(0.57);
    expect(channelFeatures.channelVelocityTrend).toBe(1.1);
  });

  it('should use population priors when snapshot is too stale', async () => {
    // Remove June 14 and add a very old snapshot
    db.prepare(`DELETE FROM channel_features WHERE channel_id = 'ch1' AND date = '2024-06-14'`).run();
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 4, 18, 2, 9)
    `).run('ch1', '2024-06-01', 0.90, 0.95, 0.92, 0.05, 2.0, 0.90);

    // Add another channel with fresh data for population stats
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch-pop', 'Pop Channel');
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3, 15, 2, 8)
    `).run('ch-pop', '2024-06-14', 0.50, 0.50, 0.50, 0.0, 1.0, 0.50);

    const channelFeatures = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use population priors, not stale 95%
    expect(channelFeatures.channelAccuracy30d).toBeCloseTo(0.50, 2);
    expect(channelFeatures.channelIsNew).toBe(true);
  });

  it('should correctly count unique mentions in cross features (not double-count across windows)', async () => {
    // The 30 mentions already have 30d outcomes
    // Add 7d outcomes for the same mentions
    for (let i = 0; i < 30; i++) {
      const mentionDate = `2024-03-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 7, i % 3 === 0 ? 1 : 0, 0.05, 'validated', mentionDate, mentionDate);
    }

    const crossFeatures = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    // Should count unique mentions, not outcomes
    expect(crossFeatures.channelTickerCount).toBe(30);

    // Different hit rates for different windows
    expect(crossFeatures.channelTickerHitRate7d).toBeCloseTo(10/30, 2); // Every 3rd hit
    expect(crossFeatures.channelTickerHitRate30d).toBeCloseTo(15/30, 2); // Every other hit
  });

  it('should preserve mention-level features exactly', async () => {
    const features = await buildPredictionFeatures(100);

    expect(features.mentionConfidence).toBe(0.85);
    expect(features.mentionSentiment).toBe('bullish');
  });

  it('should correctly handle features for multiple mentions in sequence', async () => {
    // Build features for multiple mentions
    const features100 = await buildPredictionFeatures(100);

    // Build features for one of the historical mentions (mention 15 from March)
    const features15 = await buildPredictionFeatures(15);

    // Features should be different based on mention dates
    expect(features100.mentionDate).toBe('2024-06-15');
    expect(features15.mentionDate).toBe('2024-03-15');

    // March mention should have different channel features (no June 14 snapshot available)
    // It would use population priors or older snapshots
    expect(features15.channelIsNew).toBe(true); // No snapshot before March
  });
});
