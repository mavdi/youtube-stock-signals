import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { getChannelPopulationStats, getTickerPopulationStats } from '../../activities/features.js';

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
