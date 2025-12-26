// src/__tests__/activities/aggregations.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import {
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  saveTickerAggregation,
  calculateChannelFeatures,
  calculateTickerAggregation,
  getVideoCount,
  getMentionStats,
  getAllChannels,
  type ChannelFeaturesRow,
  type TickerAggregationRow
} from '../../activities/aggregations.js';

describe('getChannelAccuracy', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');

    // Seed channel
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test Channel', '2024-01-01')`).run();

    // Seed video
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-05-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-01')`).run();
  });

  it('should exclude immature outcomes from accuracy calculation', async () => {
    const db = getDatabase();

    // Mention on June 1 - 30d outcome matures July 1 (AFTER snapshot June 15)
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v2', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    // Mention on May 1 - 30d outcome matures May 31 (BEFORE snapshot June 15)
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v1', 'AAPL', 'bullish', 0.8, '2024-05-01', '2024-05-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (2, 30, 0, 0.02, 'validated', '2024-05-01', '2024-05-31', '2024-05-31')`).run();

    const result = await getChannelAccuracy('ch1', '2024-06-15', 30);

    // Should only count May 1 mention (mature), not June 1 (immature)
    expect(result.total).toBe(1);
    expect(result.hits).toBe(0);
  });

  it('should include all mature outcomes', async () => {
    const db = getDatabase();

    // Both mentions have mature outcomes by July 15
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v2', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v1', 'AAPL', 'bullish', 0.8, '2024-05-01', '2024-05-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (2, 30, 0, 0.02, 'validated', '2024-05-01', '2024-05-31', '2024-05-31')`).run();

    const result = await getChannelAccuracy('ch1', '2024-07-15', 30);

    expect(result.total).toBe(2);
    expect(result.hits).toBe(1);
  });

  it('should apply Bayesian smoothing to hit rate', async () => {
    const db = getDatabase();

    // 3 hits out of 5 predictions
    for (let i = 1; i <= 5; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 3 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const result = await getChannelAccuracy('ch1', '2024-06-15', 30);

    expect(result.total).toBe(5);
    expect(result.hits).toBe(3);
    expect(result.hitRate.raw).toBeCloseTo(0.6, 2);
    expect(result.hitRate.smoothed).toBeCloseTo(0.533, 2); // Shrunk toward 0.5
    expect(result.hitRate.confidence).toBeCloseTo(0.333, 2);
  });
});

describe('getActiveTickers', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Old', '2024-01-01')`).run();
  });

  it('should return tickers with mentions in last 90 days', async () => {
    const db = getDatabase();

    // Recent mention (within 90 days of 2024-06-15)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();

    // Old mention (outside 90 days)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'MSFT', 'bullish', 0.8, '2024-01-01', '2024-01-01')`).run();

    const tickers = await getActiveTickers('2024-06-15');

    expect(tickers).toContain('AAPL');
    expect(tickers).not.toContain('MSFT');
  });

  it('should return unique tickers only', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bearish', 0.7, '2024-06-01', '2024-06-01')`).run();

    const tickers = await getActiveTickers('2024-06-15');

    expect(tickers).toEqual(['AAPL']);
  });

  it('should return empty array when no active tickers', async () => {
    const tickers = await getActiveTickers('2024-06-15');
    expect(tickers).toEqual([]);
  });
});

describe('getTickerMentionsWithChannelAccuracy', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch2', 'Test', '2024-06-02')`).run();
  });

  it('should return mentions with channel accuracy info', async () => {
    const db = getDatabase();

    // Seed some mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'AAPL', 'bearish', 0.7, '2024-06-02', '2024-06-02')`).run();

    // Seed some outcomes for channel 1 accuracy
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    // Use 30-day lookback to include mentions from June 1 and June 2
    const mentions = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 30, 30);

    expect(mentions.length).toBe(2);
    expect(mentions[0].ticker).toBe('AAPL');
    expect(mentions[0].confidence).toBe(0.8);
    expect(mentions[0].sentiment).toBe('bullish');
    expect(mentions[0].channelId).toBe('ch1');
    // Channel accuracy should be calculated per channel
    expect(mentions[0].channelAccuracy).toBeDefined();
  });

  it('should filter by lookback days', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();

    // 7-day lookback from June 10 starts June 3
    const mentions7d = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 7, 30);
    expect(mentions7d.length).toBe(0); // June 1 is outside 7-day window

    const mentions30d = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 30, 30);
    expect(mentions30d.length).toBe(1); // June 1 is within 30-day window
  });
});

describe('saveChannelFeatures', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    const db = getDatabase();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
  });

  it('should insert new channel features', async () => {
    const features: ChannelFeaturesRow = {
      channelId: 'ch1',
      date: '2024-06-15',
      accuracy7d: 0.75,
      accuracy30d: 0.70,
      accuracy90d: 0.65,
      accuracy180d: 0.60,
      accuracyTrend: 0.05,
      videos7d: 5,
      videos30d: 15,
      videosPerDay7d: 0.714,
      videosPerDay30d: 0.5,
      velocityTrend: 1.43,
      mentionsPerVideo7d: 2.5,
      mentionsPerVideo30d: 2.0,
      avgConfidence7d: 0.8,
      avgConfidence30d: 0.75,
      confidenceAccuracyCorr30d: 0.3,
      accuracyStddev30d: 0.1,
      sentimentRatio7d: 0.6,
      uniqueTickers7d: 10,
      uniqueTickers30d: 25,
    };

    await saveChannelFeatures(features);

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM channel_features WHERE channel_id = ? AND date = ?').get('ch1', '2024-06-15') as any;

    expect(row.accuracy_7d).toBeCloseTo(0.75, 2);
    expect(row.accuracy_trend).toBeCloseTo(0.05, 2);
    expect(row.videos_per_day_7d).toBeCloseTo(0.714, 2);
    expect(row.velocity_trend).toBeCloseTo(1.43, 2);
  });

  it('should upsert on conflict', async () => {
    const features1: ChannelFeaturesRow = {
      channelId: 'ch1',
      date: '2024-06-15',
      accuracy7d: 0.70,
      accuracy30d: null,
      accuracy90d: null,
      accuracy180d: null,
      accuracyTrend: null,
      videos7d: 5,
      videos30d: 10,
      videosPerDay7d: 0.5,
      videosPerDay30d: 0.33,
      velocityTrend: 1.5,
      mentionsPerVideo7d: null,
      mentionsPerVideo30d: null,
      avgConfidence7d: null,
      avgConfidence30d: null,
      confidenceAccuracyCorr30d: null,
      accuracyStddev30d: null,
      sentimentRatio7d: null,
      uniqueTickers7d: 0,
      uniqueTickers30d: 0,
    };

    await saveChannelFeatures(features1);

    const features2: ChannelFeaturesRow = {
      ...features1,
      accuracy7d: 0.80, // Updated
    };

    await saveChannelFeatures(features2);

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM channel_features WHERE channel_id = ?').all('ch1');
    expect(rows.length).toBe(1);
    expect((rows[0] as any).accuracy_7d).toBeCloseTo(0.80, 2);
  });
});

describe('saveTickerAggregation', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('should insert new ticker aggregation', async () => {
    const agg: TickerAggregationRow = {
      ticker: 'AAPL',
      date: '2024-06-15',
      mentionCount7d: 5,
      mentionCount30d: 20,
      mentionVelocity7d: 0.714,
      bullishRatio7d: 0.8,
      bullishRatio30d: 0.7,
      avgConfidence7d: 0.85,
      avgConfidence30d: 0.80,
      weightedAvgConfidence7d: 0.82,
      weightedAvgConfidence30d: 0.78,
      hitRate7d: 0.6,
      hitRate30d: 0.55,
      uniqueChannels7d: 3,
      uniqueChannels30d: 8,
    };

    await saveTickerAggregation(agg);

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM ticker_aggregations WHERE ticker = ? AND date = ?').get('AAPL', '2024-06-15') as any;

    expect(row.mention_count_7d).toBe(5);
    expect(row.bullish_ratio_7d).toBeCloseTo(0.8, 2);
    expect(row.weighted_avg_confidence_7d).toBeCloseTo(0.82, 2);
  });

  it('should upsert on conflict', async () => {
    const agg1: TickerAggregationRow = {
      ticker: 'AAPL',
      date: '2024-06-15',
      mentionCount7d: 5,
      mentionCount30d: 20,
      mentionVelocity7d: 0.714,
      bullishRatio7d: 0.8,
      bullishRatio30d: 0.7,
      avgConfidence7d: 0.85,
      avgConfidence30d: 0.80,
      weightedAvgConfidence7d: null,
      weightedAvgConfidence30d: null,
      hitRate7d: null,
      hitRate30d: null,
      uniqueChannels7d: 3,
      uniqueChannels30d: 8,
    };

    await saveTickerAggregation(agg1);

    const agg2: TickerAggregationRow = {
      ...agg1,
      mentionCount7d: 10, // Updated
    };

    await saveTickerAggregation(agg2);

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM ticker_aggregations WHERE ticker = ?').all('AAPL');
    expect(rows.length).toBe(1);
    expect((rows[0] as any).mention_count_7d).toBe(10);
  });
});

describe('getVideoCount', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
  });

  it('should count videos in the given window', () => {
    const db = getDatabase();

    // 3 videos within 7 days of 2024-06-10
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test1', '2024-06-04')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-07')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v3', 'ch1', 'Test3', '2024-06-10')`).run();

    // 1 video outside 7 days but within 30 days
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v4', 'ch1', 'Test4', '2024-05-20')`).run();

    const count7d = getVideoCount('ch1', '2024-06-10', 7);
    const count30d = getVideoCount('ch1', '2024-06-10', 30);

    expect(count7d).toBe(3);
    expect(count30d).toBe(4);
  });

  it('should return 0 when no videos in window', () => {
    const count = getVideoCount('ch1', '2024-06-10', 7);
    expect(count).toBe(0);
  });
});

describe('getMentionStats', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-05')`).run();
  });

  it('should calculate mention statistics', () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'MSFT', 'bullish', 0.6, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'TSLA', 'bearish', 0.7, '2024-06-05', '2024-06-05')`).run();

    const stats = getMentionStats('ch1', '2024-06-10', 7);

    expect(stats.totalMentions).toBe(3);
    expect(stats.avgConfidence).toBeCloseTo(0.7, 2); // (0.8 + 0.6 + 0.7) / 3
    expect(stats.bullishRatio).toBeCloseTo(0.667, 2); // 2/3
    expect(stats.uniqueTickers).toBe(3);
  });

  it('should return null ratios when no mentions', () => {
    const stats = getMentionStats('ch1', '2024-06-10', 7);

    expect(stats.totalMentions).toBe(0);
    expect(stats.avgConfidence).toBeNull();
    expect(stats.bullishRatio).toBeNull();
    expect(stats.uniqueTickers).toBe(0);
  });
});

describe('calculateChannelFeatures', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
  });

  it('should calculate all feature fields', async () => {
    const db = getDatabase();

    // Seed videos
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test1', '2024-06-04')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-06')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v3', 'ch1', 'Test3', '2024-06-08')`).run();

    // Seed mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-04', '2024-06-04')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'MSFT', 'bearish', 0.7, '2024-06-06', '2024-06-06')`).run();

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.channelId).toBe('ch1');
    expect(features.date).toBe('2024-06-10');
    expect(features.videos7d).toBe(3);
    expect(features.videosPerDay7d).toBeCloseTo(0.429, 2); // 3/7
    expect(features.uniqueTickers7d).toBe(2);
  });

  it('should calculate accuracy with Bayesian smoothing', async () => {
    const db = getDatabase();

    // Seed video and mentions with outcomes
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-03-01')`).run();

    for (let i = 1; i <= 5; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 3 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    // 3/5 = 60% raw, smoothed toward 50%
    expect(features.accuracy30d).toBeCloseTo(0.533, 2);
  });

  it('should calculate velocity trend', async () => {
    const db = getDatabase();

    // 7 videos in last 7 days (June 4-10)
    for (let i = 0; i < 7; i++) {
      const day = 10 - i;
      db.prepare(`INSERT INTO videos (id, channel_id, title, published_at)
        VALUES ('v${i}', 'ch1', 'Test', '2024-06-${day.toString().padStart(2, '0')}')`).run();
    }
    // 7 more videos earlier in the month (May 12-18)
    for (let i = 7; i < 14; i++) {
      const day = 18 - (i - 7);
      db.prepare(`INSERT INTO videos (id, channel_id, title, published_at)
        VALUES ('v${i}', 'ch1', 'Test', '2024-05-${day.toString().padStart(2, '0')}')`).run();
    }

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.videos7d).toBe(7);
    expect(features.videos30d).toBe(14);
    expect(features.velocityTrend).toBeCloseTo(2.14, 1); // Accelerating: (7/7) / (14/30)
  });

  it('should handle channel with no data', async () => {
    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.videos7d).toBe(0);
    expect(features.videos30d).toBe(0);
    expect(features.uniqueTickers7d).toBe(0);
    expect(features.velocityTrend).toBeNull();
    expect(features.mentionsPerVideo7d).toBeNull();
  });

  it('should calculate mentions per video', async () => {
    const db = getDatabase();

    // 2 videos with 4 mentions total
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test1', '2024-06-05')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-07')`).run();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'MSFT', 'bullish', 0.7, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'TSLA', 'bearish', 0.9, '2024-06-07', '2024-06-07')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'NVDA', 'bullish', 0.6, '2024-06-07', '2024-06-07')`).run();

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.mentionsPerVideo7d).toBeCloseTo(2.0, 2); // 4 mentions / 2 videos
  });
});

describe('calculateTickerAggregation', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-05')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch2', 'Test', '2024-06-06')`).run();
  });

  it('should calculate mention counts and velocity', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'AAPL', 'bearish', 0.7, '2024-06-06', '2024-06-06')`).run();

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.ticker).toBe('AAPL');
    expect(agg.mentionCount7d).toBe(2);
    expect(agg.mentionVelocity7d).toBeCloseTo(0.286, 2); // 2/7
    expect(agg.uniqueChannels7d).toBe(2);
  });

  it('should calculate bullish ratio', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.7, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'AAPL', 'bearish', 0.9, '2024-06-06', '2024-06-06')`).run();

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.bullishRatio7d).toBeCloseTo(0.667, 2); // 2/3
  });

  it('should calculate weighted confidence using channel accuracy', async () => {
    const db = getDatabase();

    // Seed mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.9, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'AAPL', 'bullish', 0.7, '2024-06-06', '2024-06-06')`).run();

    // Seed outcomes for channel 1 (to build accuracy)
    for (let i = 3; i <= 12; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'TSLA', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 10 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.avgConfidence7d).toBeCloseTo(0.8, 2); // (0.9 + 0.7) / 2
    // Weighted should favor channel 1 which has some accuracy data
    expect(agg.weightedAvgConfidence7d).toBeDefined();
  });

  it('should handle empty mentions', async () => {
    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.ticker).toBe('AAPL');
    expect(agg.mentionCount7d).toBe(0);
    expect(agg.mentionCount30d).toBe(0);
    expect(agg.mentionVelocity7d).toBe(0);
    expect(agg.bullishRatio7d).toBeNull();
    expect(agg.avgConfidence7d).toBeNull();
    expect(agg.weightedAvgConfidence7d).toBeNull();
    expect(agg.uniqueChannels7d).toBe(0);
  });

  it('should calculate 30d metrics separately from 7d', async () => {
    const db = getDatabase();

    // Videos with mentions at different times
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v3', 'ch1', 'Old', '2024-05-15')`).run();

    // Recent mention (within 7d of 2024-06-10)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();

    // Older mention (outside 7d but within 30d)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v3', 'AAPL', 'bearish', 0.6, '2024-05-15', '2024-05-15')`).run();

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.mentionCount7d).toBe(1);
    expect(agg.mentionCount30d).toBe(2);
    expect(agg.bullishRatio7d).toBe(1.0); // 1/1 bullish in 7d
    expect(agg.bullishRatio30d).toBe(0.5); // 1/2 bullish in 30d
  });
});

describe('getAllChannels', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('should return all channels', async () => {
    const db = getDatabase();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-02')`).run();

    const channels = await getAllChannels();

    expect(channels.length).toBe(2);
    expect(channels[0].id).toBe('ch1');
    expect(channels[0].name).toBe('Channel 1');
  });

  it('should return empty array when no channels', async () => {
    const channels = await getAllChannels();
    expect(channels).toEqual([]);
  });
});
