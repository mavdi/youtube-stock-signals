// src/__tests__/integration/aggregations.integration.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { calculateChannelFeatures, calculateTickerAggregation } from '../../activities/aggregations.js';

describe('Aggregations Integration', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');

    // Seed test data
    // Video published on May 15, snapshot will be June 1 (within 30 days)
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test Channel', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test Video', '2024-05-15')`).run();

    // Seed mentions with outcomes
    // Mentions on May 1 with 30d window matures May 31 (before June 1 snapshot)
    for (let i = 1; i <= 10; i++) {
      db.prepare(`
        INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', '${i <= 6 ? 'bullish' : 'bearish'}', ${0.7 + i * 0.02}, '2024-05-01', '2024-05-01')
      `).run();

      db.prepare(`
        INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 6 ? 1 : 0}, 0.02, 'validated', '2024-05-01', '2024-05-31', '2024-05-31')
      `).run();
    }
  });

  it('should calculate channel features with Bayesian smoothing', async () => {
    const features = await calculateChannelFeatures('ch1', '2024-06-01');

    expect(features.channelId).toBe('ch1');
    expect(features.date).toBe('2024-06-01');

    // 6/10 = 60% raw, smoothed toward 50%
    // smoothed = (10/(10+10)) * 0.6 + (10/(10+10)) * 0.5 = 0.55
    expect(features.accuracy30d).toBeCloseTo(0.55, 2);

    expect(features.uniqueTickers30d).toBe(1); // Only AAPL
    expect(features.sentimentRatio7d).toBeDefined();
  });

  it('should calculate ticker aggregation with weighted confidence', async () => {
    const agg = await calculateTickerAggregation('AAPL', '2024-06-01');

    expect(agg.ticker).toBe('AAPL');
    expect(agg.mentionCount30d).toBe(10);
    expect(agg.bullishRatio30d).toBeCloseTo(0.6, 2); // 6/10
    expect(agg.avgConfidence30d).toBeDefined();
    expect(agg.weightedAvgConfidence30d).toBeDefined();
  });

  it('should respect maturity filter in accuracy calculation', async () => {
    const db = getDatabase();

    // Add immature outcome (mention on May 20, 30d window matures June 19, after snapshot June 1)
    db.prepare(`
      INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (100, 'v1', 'TSLA', 'bullish', 0.9, '2024-05-20', '2024-05-20')
    `).run();
    db.prepare(`
      INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (100, 30, 1, 0.02, 'validated', '2024-05-20', '2024-06-19', '2024-06-19')
    `).run();

    // Snapshot on June 1 should NOT include May 20 mention (matures June 19)
    const features = await calculateChannelFeatures('ch1', '2024-06-01');

    // Should still only count the 10 original May 1 mentions
    // The May 20 mention is immature by June 1
    expect(features.accuracy30d).toBeCloseTo(0.55, 2);
  });
});
