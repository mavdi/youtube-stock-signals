// src/__tests__/activities/aggregations.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { getChannelAccuracy, getActiveTickers, getTickerMentionsWithChannelAccuracy } from '../../activities/aggregations.js';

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
