import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import Database from 'better-sqlite3';
import { createDatabase } from '../../lib/db.js';
import { createDbActivities, type DbActivities } from '../../activities/db.js';
import { resolveDelistedOutcomes } from '../../activities/validation.js';
import type { DelistingInfo } from '../../activities/tickers.js';

const TEST_DB_PATH = './data/test-validation.db';

describe('resolveDelistedOutcomes', () => {
  let rawDb: Database.Database;
  let db: DbActivities;

  beforeEach(() => {
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
    rawDb = createDatabase(TEST_DB_PATH);
    db = createDbActivities(rawDb);
  });

  afterEach(() => {
    rawDb.close();
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  it('creates outcomes with delisted status', async () => {
    // Setup: channel, video, mention
    await db.upsertChannel({
      id: 'ch1',
      name: 'Test',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v1',
      channelId: 'ch1',
      title: 'Test',
      publishedAt: '2024-01-15T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v1',
      ticker: 'TWTR',
      sentiment: 'bearish',
      confidence: 0.8,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-01-15',
    });

    // Setup prices
    await db.savePrices([
      { ticker: 'TWTR', date: '2024-01-15', open: 50, high: 51, low: 49, close: 50, volume: 1000000, adjOpen: 50, adjHigh: 51, adjLow: 49, adjClose: 50, adjVolume: 1000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'TWTR', date: '2024-02-01', open: 35, high: 36, low: 34, close: 35, volume: 2000000, adjOpen: 35, adjHigh: 36, adjLow: 34, adjClose: 35, adjVolume: 2000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-01-15', open: 500, high: 505, low: 498, close: 500, volume: 50000000, adjOpen: 500, adjHigh: 505, adjLow: 498, adjClose: 500, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-02-01', open: 510, high: 512, low: 508, close: 510, volume: 50000000, adjOpen: 510, adjHigh: 512, adjLow: 508, adjClose: 510, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
    ]);

    const delistingInfo: DelistingInfo = {
      ticker: 'TWTR',
      endDate: '2024-02-01',
    };

    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);
    expect(outcomes.length).toBeGreaterThan(0);

    // Check status is 'delisted'
    const outcome = outcomes[0];
    expect(outcome.status).toBe('delisted');
    expect(outcome.hit).toBe(true); // Bearish prediction on stock that dropped 30%
  });

  it('skips windows completed before delisting', async () => {
    // Setup: mention from 100+ days before delisting
    await db.upsertChannel({
      id: 'ch2',
      name: 'Test2',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v2',
      channelId: 'ch2',
      title: 'Test2',
      publishedAt: '2023-10-01T12:00:00Z', // ~4 months before delisting
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v2',
      ticker: 'OLD',
      sentiment: 'bullish',
      confidence: 0.7,
      extractedAt: new Date().toISOString(),
      mentionDate: '2023-10-01',
    });

    // Already scored 7d and 30d windows (normal validation)
    await db.saveOutcomesV2([
      { mentionId, windowDays: 7, priceAtMention: 100, priceAtWindow: 105, spyAtMention: 500, spyAtWindow: 505, tickerReturn: 0.05, spyReturn: 0.01, excessReturn: 0.04, hit: true, thresholdUsed: 0.0125, status: 'validated', mentionDate: '2023-10-01', windowDate: '2023-10-08', scoredAt: new Date().toISOString() },
      { mentionId, windowDays: 30, priceAtMention: 100, priceAtWindow: 110, spyAtMention: 500, spyAtWindow: 510, tickerReturn: 0.10, spyReturn: 0.02, excessReturn: 0.08, hit: true, thresholdUsed: 0.026, status: 'validated', mentionDate: '2023-10-01', windowDate: '2023-10-31', scoredAt: new Date().toISOString() },
    ]);

    const delistingInfo: DelistingInfo = {
      ticker: 'OLD',
      endDate: '2024-02-01',
    };

    // This should not create new outcomes for already-scored windows
    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);
    // Should still only have 2 outcomes (7d and 30d from before)
    // 90d and 180d would be after delisting, handled by this function
    expect(outcomes.filter(o => o.status === 'validated')).toHaveLength(2);
  });

  it('handles mentions with no prices gracefully', async () => {
    // Setup: channel, video, mention but no prices
    await db.upsertChannel({
      id: 'ch3',
      name: 'Test3',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v3',
      channelId: 'ch3',
      title: 'Test3',
      publishedAt: '2024-01-15T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v3',
      ticker: 'NOPRICES',
      sentiment: 'bullish',
      confidence: 0.8,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-01-15',
    });

    const delistingInfo: DelistingInfo = {
      ticker: 'NOPRICES',
      endDate: '2024-02-01',
    };

    // Should not throw
    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);
    expect(outcomes).toHaveLength(0);
  });

  it('resolves all windows extending past delisting date', async () => {
    // Setup: mention 10 days before delisting (7d window ends before delisting, 30/90/180d after)
    await db.upsertChannel({
      id: 'ch4',
      name: 'Test4',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v4',
      channelId: 'ch4',
      title: 'Test4',
      publishedAt: '2024-01-22T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v4',
      ticker: 'DELIST',
      sentiment: 'bearish',
      confidence: 0.9,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-01-22',
    });

    // Add prices
    await db.savePrices([
      { ticker: 'DELIST', date: '2024-01-22', open: 100, high: 101, low: 99, close: 100, volume: 1000000, adjOpen: 100, adjHigh: 101, adjLow: 99, adjClose: 100, adjVolume: 1000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'DELIST', date: '2024-02-01', open: 80, high: 81, low: 79, close: 80, volume: 2000000, adjOpen: 80, adjHigh: 81, adjLow: 79, adjClose: 80, adjVolume: 2000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-01-22', open: 500, high: 505, low: 498, close: 500, volume: 50000000, adjOpen: 500, adjHigh: 505, adjLow: 498, adjClose: 500, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-02-01', open: 510, high: 512, low: 508, close: 510, volume: 50000000, adjOpen: 510, adjHigh: 512, adjLow: 508, adjClose: 510, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
    ]);

    const delistingInfo: DelistingInfo = {
      ticker: 'DELIST',
      endDate: '2024-02-01',
    };

    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);

    // 7d window: 2024-01-29 is before delisting (2024-02-01), should NOT be created by this function
    // 30d window: 2024-02-21 is after delisting, should be created with delisted status
    // 90d window: 2024-04-21 is after delisting, should be created with delisted status
    // 180d window: 2024-07-20 is after delisting, should be created with delisted status
    const delistedOutcomes = outcomes.filter(o => o.status === 'delisted');
    expect(delistedOutcomes.length).toBe(3); // 30d, 90d, 180d

    // All should have windowDate set to the delisting date
    for (const outcome of delistedOutcomes) {
      expect(outcome.windowDate).toBe('2024-02-01');
    }
  });
});
