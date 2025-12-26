import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import Database from 'better-sqlite3';
import { createDatabase } from '../../lib/db.js';
import {
  createDbActivities,
  type DbActivities,
} from '../../activities/db.js';
import type { OutcomeV2 } from '../../lib/schema.js';

const TEST_DB_PATH = './data/test-activities.db';

describe('database activities', () => {
  let db: Database.Database;
  let activities: DbActivities;

  beforeEach(() => {
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
    db = createDatabase(TEST_DB_PATH);
    activities = createDbActivities(db);
  });

  afterEach(() => {
    db.close();
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  describe('channels', () => {
    it('upserts and retrieves a channel', async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });

      const channel = await activities.getChannel('UC123');
      expect(channel).not.toBeNull();
      expect(channel?.name).toBe('Test Channel');
    });
  });

  describe('videos', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
    });

    it('saves and retrieves a video', async () => {
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: 'This is a test transcript',
        processedAt: new Date().toISOString(),
      });

      const video = await activities.getVideo('vid123');
      expect(video).not.toBeNull();
      expect(video?.title).toBe('Test Video');
      expect(video?.transcript).toBe('This is a test transcript');
    });

    it('returns null for nonexistent video', async () => {
      const video = await activities.getVideo('nonexistent');
      expect(video).toBeNull();
    });

    it('gets latest video date for channel', async () => {
      await activities.saveVideo({
        id: 'vid1',
        channelId: 'UC123',
        title: 'Old Video',
        publishedAt: '2024-01-01T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      });
      await activities.saveVideo({
        id: 'vid2',
        channelId: 'UC123',
        title: 'New Video',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      });

      const latest = await activities.getLatestVideoDate('UC123');
      expect(latest).toBe('2024-12-15T00:00:00.000Z');
    });

    it('returns null when channel has no videos', async () => {
      const latest = await activities.getLatestVideoDate('UC123');
      expect(latest).toBeNull();
    });
  });

  describe('mentions', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: 'Some transcript',
        processedAt: new Date().toISOString(),
      });
    });

    it('saves and retrieves mentions', async () => {
      await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.85,
          reasoning: 'Strong buy signal',
          extractedAt: new Date().toISOString(),
        },
        {
          videoId: 'vid123',
          ticker: 'NVDA',
          sentiment: 'bearish',
          confidence: 0.6,
          reasoning: null,
          extractedAt: new Date().toISOString(),
        },
      ]);

      const mentions = await activities.getMentionsForVideo('vid123');
      expect(mentions).toHaveLength(2);
      expect(mentions[0].ticker).toBe('AAPL');
      expect(mentions[1].ticker).toBe('NVDA');
    });

    it('returns valid mention IDs when saving mentions', async () => {
      const mentionIds = await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.85,
          reasoning: 'Strong buy signal',
          extractedAt: new Date().toISOString(),
        },
        {
          videoId: 'vid123',
          ticker: 'NVDA',
          sentiment: 'bearish',
          confidence: 0.6,
          reasoning: null,
          extractedAt: new Date().toISOString(),
        },
      ]);

      // Verify we got the correct number of IDs
      expect(mentionIds).toHaveLength(2);

      // Verify IDs are valid numbers
      expect(mentionIds[0]).toBeGreaterThan(0);
      expect(mentionIds[1]).toBeGreaterThan(0);

      // Verify we can create outcomes with these IDs
      await activities.saveOutcome({
        mentionId: mentionIds[0],
        priceAtVideo: 150.00,
        priceAtCheck: 156.00,
        pctChange: 4.0,
        correct: true,
        scoredAt: new Date().toISOString(),
      });

      const outcome = await activities.getOutcome(mentionIds[0]);
      expect(outcome).not.toBeNull();
      expect(outcome?.mentionId).toBe(mentionIds[0]);
    });
  });

  describe('tickers', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: 'Some transcript',
        processedAt: new Date().toISOString(),
      });
    });

    it('gets unique tickers from recent mentions', async () => {
      const now = new Date();
      await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.8,
          reasoning: null,
          extractedAt: now.toISOString(),
        },
        {
          videoId: 'vid123',
          ticker: 'NVDA',
          sentiment: 'bearish',
          confidence: 0.6,
          reasoning: null,
          extractedAt: now.toISOString(),
        },
        {
          videoId: 'vid123',
          ticker: 'AAPL', // duplicate
          sentiment: 'bullish',
          confidence: 0.9,
          reasoning: null,
          extractedAt: now.toISOString(),
        },
      ]);

      const tickers = await activities.getRecentMentionTickers(30);

      expect(tickers).toHaveLength(2);
      expect(tickers).toContain('AAPL');
      expect(tickers).toContain('NVDA');
    });
  });

  describe('scoring', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });

      // Create video from 20 days ago
      const videoDate = new Date();
      videoDate.setDate(videoDate.getDate() - 20);

      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: videoDate.toISOString(),
        transcript: 'Some transcript',
        processedAt: videoDate.toISOString(),
      });

      await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.8,
          reasoning: null,
          extractedAt: videoDate.toISOString(),
        },
      ]);
    });

    it('gets unscored mentions older than N days', async () => {
      const mentions = await activities.getUnscoredMentionsOlderThan(14);

      expect(mentions).toHaveLength(1);
      expect(mentions[0].ticker).toBe('AAPL');
    });

    it('gets video publish date for a mention', async () => {
      const mentions = await activities.getUnscoredMentionsOlderThan(14);
      const videoDate = await activities.getVideoPublishDate(mentions[0].videoId);

      expect(videoDate).toBeDefined();
    });

    it('saves and retrieves outcome', async () => {
      const mentions = await activities.getUnscoredMentionsOlderThan(14);

      await activities.saveOutcome({
        mentionId: mentions[0].id!,
        priceAtVideo: 150.00,
        priceAtCheck: 156.00,
        pctChange: 4.0,
        correct: true,
        scoredAt: new Date().toISOString(),
      });

      const outcome = await activities.getOutcome(mentions[0].id!);
      expect(outcome).not.toBeNull();
      expect(outcome?.correct).toBe(true);
      expect(outcome?.pctChange).toBe(4.0);
    });

    it('excludes already scored mentions', async () => {
      const mentions = await activities.getUnscoredMentionsOlderThan(14);

      await activities.saveOutcome({
        mentionId: mentions[0].id!,
        priceAtVideo: 150.00,
        priceAtCheck: 156.00,
        pctChange: 4.0,
        correct: true,
        scoredAt: new Date().toISOString(),
      });

      const unscoredAfter = await activities.getUnscoredMentionsOlderThan(14);
      expect(unscoredAfter).toHaveLength(0);
    });
  });

  describe('validation', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
    });

    it('rejects invalid video data', async () => {
      await expect(
        activities.saveVideo({
          id: 'vid123',
          channelId: 'UC123',
          title: 'Test Video',
          publishedAt: 'invalid-date', // Invalid datetime
          transcript: null,
          processedAt: null,
        })
      ).rejects.toThrow();
    });

    it('rejects invalid mention data', async () => {
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: null,
        processedAt: null,
      });

      await expect(
        activities.saveMentions([
          {
            videoId: 'vid123',
            ticker: 'AAPL',
            sentiment: 'bullish',
            confidence: 1.5, // Invalid confidence > 1
            reasoning: null,
            extractedAt: new Date().toISOString(),
          },
        ])
      ).rejects.toThrow();
    });

    it('rejects invalid outcome data', async () => {
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: null,
        processedAt: null,
      });

      await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.8,
          reasoning: null,
          extractedAt: new Date().toISOString(),
        },
      ]);

      const mentions = await activities.getMentionsForVideo('vid123');

      await expect(
        activities.saveOutcome({
          mentionId: mentions[0].id!,
          priceAtVideo: 150.0,
          priceAtCheck: 156.0,
          pctChange: 4.0,
          correct: true,
          scoredAt: 'invalid-date', // Invalid datetime
        })
      ).rejects.toThrow();
    });

    it('rejects invalid channel features data', async () => {
      await expect(
        activities.saveChannelFeatures({
          channelId: 'UC123',
          date: '2024-12-15',
          accuracy7d: 0.75,
          accuracy30d: 0.7,
          accuracy90d: null,
          accuracy180d: null,
          videos7d: 5,
          videos30d: 20,
          mentionsPerVideo7d: 2.5,
          mentionsPerVideo30d: 3.0,
          avgConfidence7d: 0.8,
          confidenceAccuracyCorr30d: 0.5,
          accuracyStddev30d: 0.1,
          sentimentRatio7d: 0.6,
          uniqueTickers7d: 10,
          // Missing uniqueTickers30d - required field
        } as any)
      ).rejects.toThrow();
    });
  });

  describe('features', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });

      // Create videos over several days
      for (let i = 0; i < 10; i++) {
        const date = new Date();
        date.setDate(date.getDate() - i);

        await activities.saveVideo({
          id: `vid${i}`,
          channelId: 'UC123',
          title: `Video ${i}`,
          publishedAt: date.toISOString(),
          transcript: 'transcript',
          processedAt: date.toISOString(),
        });

        await activities.saveMentions([
          {
            videoId: `vid${i}`,
            ticker: 'AAPL',
            sentiment: i % 2 === 0 ? 'bullish' : 'bearish',
            confidence: 0.5 + i * 0.05,
            reasoning: null,
            extractedAt: date.toISOString(),
          },
        ]);
      }
    });

    it('gets mentions with outcomes for a channel in date range', async () => {
      const endDate = new Date().toISOString();
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 7);

      const mentions = await activities.getMentionsWithOutcomesForChannel(
        'UC123',
        startDate.toISOString(),
        endDate
      );

      expect(mentions.length).toBeGreaterThan(0);
      expect(mentions.length).toBeLessThanOrEqual(8); // 7 days
    });

    it('gets video count for channel in date range', async () => {
      const endDate = new Date().toISOString();
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 7);

      const count = await activities.getVideoCountForChannel(
        'UC123',
        startDate.toISOString(),
        endDate
      );

      expect(count).toBeGreaterThan(0);
    });

    it('saves and retrieves channel features', async () => {
      const features = {
        channelId: 'UC123',
        date: '2024-12-15',
        accuracy7d: 0.75,
        accuracy30d: 0.70,
        accuracy90d: null,
        accuracy180d: null,
        videos7d: 5,
        videos30d: 20,
        mentionsPerVideo7d: 2.5,
        mentionsPerVideo30d: 3.0,
        avgConfidence7d: 0.8,
        confidenceAccuracyCorr30d: 0.5,
        accuracyStddev30d: 0.1,
        sentimentRatio7d: 0.6,
        uniqueTickers7d: 10,
        uniqueTickers30d: 25,
      };

      await activities.saveChannelFeatures(features);

      const retrieved = await activities.getChannelFeatures('UC123', '2024-12-15');
      expect(retrieved).not.toBeNull();
      expect(retrieved?.accuracy7d).toBe(0.75);
      expect(retrieved?.videos7d).toBe(5);
    });
  });

  describe('saveMention with enhanced fields', () => {
    it('should save mention with all new fields', async () => {
      // First create a channel and video
      await activities.upsertChannel({ id: 'UC123', name: 'Test Channel', addedAt: new Date().toISOString() });
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: '2024-06-15T10:00:00Z',
        transcript: null,
        processedAt: null,
      });

      await activities.saveMention({
        videoId: 'vid123',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.85,
        reasoning: 'Strong outlook',
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-06-15',
        prediction: 'expects $200 by year end',
        priceTarget: 200,
        timeframe: 'by end of year',
      });

      const mentions = await activities.getMentionsByVideo('vid123');
      expect(mentions[0].mentionDate).toBe('2024-06-15');
      expect(mentions[0].prediction).toBe('expects $200 by year end');
      expect(mentions[0].priceTarget).toBe(200);
      expect(mentions[0].timeframe).toBe('by end of year');
    });

    it('should save mention with null optional fields', async () => {
      await activities.upsertChannel({ id: 'UC123', name: 'Test Channel', addedAt: new Date().toISOString() });
      await activities.saveVideo({
        id: 'vid456',
        channelId: 'UC123',
        title: 'Test Video 2',
        publishedAt: '2024-06-15T10:00:00Z',
        transcript: null,
        processedAt: null,
      });

      await activities.saveMention({
        videoId: 'vid456',
        ticker: 'MSFT',
        sentiment: 'bearish',
        confidence: 0.6,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-06-15',
      });

      const mentions = await activities.getMentionsByVideo('vid456');
      expect(mentions[0].prediction).toBeNull();
      expect(mentions[0].priceTarget).toBeNull();
      expect(mentions[0].timeframe).toBeNull();
    });
  });

  describe('updateChannelMetadata', () => {
    beforeEach(async () => {
      await activities.upsertChannel({ id: 'UC123', name: 'Test Channel', addedAt: new Date().toISOString() });
    });

    it('should update channel metadata', async () => {
      await activities.updateChannelMetadata('UC123', {
        subscriberCount: 100000,
        videoCount: 500,
        description: 'A test channel',
      });

      const channel = await activities.getChannel('UC123');
      expect(channel?.subscriberCount).toBe(100000);
      expect(channel?.videoCount).toBe(500);
      expect(channel?.description).toBe('A test channel');
      expect(channel?.metadataUpdatedAt).toBeDefined();
    });

    it('should handle null values', async () => {
      await activities.updateChannelMetadata('UC123', {
        subscriberCount: null,
        videoCount: null,
        description: null,
      });

      const channel = await activities.getChannel('UC123');
      expect(channel?.subscriberCount).toBeNull();
    });
  });

  describe('getClosestPrice', () => {
    beforeEach(async () => {
      // Seed prices: Mon Dec 23, Tue Dec 24 (no Dec 25-26 Christmas)
      const prices = [
        { ticker: 'AAPL', date: '2024-12-23', close: 150 },
        { ticker: 'AAPL', date: '2024-12-24', close: 151 },
        { ticker: 'AAPL', date: '2024-12-27', close: 152 }, // Friday after Christmas
      ].map(p => ({
        ...p,
        open: p.close,
        high: p.close,
        low: p.close,
        volume: 1000000,
        adjOpen: p.close,
        adjHigh: p.close,
        adjLow: p.close,
        adjClose: p.close,
        adjVolume: 1000000,
        divCash: 0,
        splitFactor: 1,
        fetchedAt: '2024-12-27T22:00:00.000Z',
      }));

      await activities.savePrices(prices);
    });

    it('returns exact date when available', async () => {
      const price = await activities.getClosestPrice('AAPL', '2024-12-24');
      expect(price?.date).toBe('2024-12-24');
    });

    it('falls back to previous trading day for Christmas', async () => {
      const price = await activities.getClosestPrice('AAPL', '2024-12-25');
      expect(price?.date).toBe('2024-12-24');
    });

    it('falls back to Friday for Saturday request', async () => {
      const price = await activities.getClosestPrice('AAPL', '2024-12-28');
      expect(price?.date).toBe('2024-12-27');
    });

    it('returns null if no price within lookback window', async () => {
      const price = await activities.getClosestPrice('AAPL', '2024-01-01', 3);
      expect(price).toBeNull();
    });

    it('respects custom lookback days', async () => {
      const price = await activities.getClosestPrice('AAPL', '2024-12-30', 2);
      expect(price).toBeNull(); // Dec 27 is 3 days back
    });
  });

  describe('getLatestPriceDate', () => {
    it('returns most recent date for ticker', async () => {
      const prices = ['2024-12-01', '2024-12-15', '2024-12-10'].map(date => ({
        ticker: 'AAPL',
        date,
        open: 150,
        high: 150,
        low: 150,
        close: 150,
        volume: 1000000,
        adjOpen: 150,
        adjHigh: 150,
        adjLow: 150,
        adjClose: 150,
        adjVolume: 1000000,
        divCash: 0,
        splitFactor: 1,
        fetchedAt: '2024-12-15T22:00:00.000Z',
      }));

      await activities.savePrices(prices);
      const latest = await activities.getLatestPriceDate('AAPL');

      expect(latest).toBe('2024-12-15');
    });

    it('returns null for ticker with no prices', async () => {
      const latest = await activities.getLatestPriceDate('UNKNOWN');
      expect(latest).toBeNull();
    });
  });

  describe('getDistinctMentionTickers', () => {
    beforeEach(async () => {
      // Create channel and video first
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'vid1',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: 'test',
        processedAt: null,
      });
    });

    it('returns unique tickers from mentions', async () => {
      await activities.saveMention({
        videoId: 'vid1',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        extractedAt: new Date().toISOString(),
      });
      await activities.saveMention({
        videoId: 'vid1',
        ticker: 'NVDA',
        sentiment: 'bullish',
        confidence: 0.7,
        extractedAt: new Date().toISOString(),
      });
      await activities.saveMention({
        videoId: 'vid1',
        ticker: 'AAPL', // Duplicate
        sentiment: 'bearish',
        confidence: 0.6,
        extractedAt: new Date().toISOString(),
      });

      const tickers = await activities.getDistinctMentionTickers();

      expect(tickers).toHaveLength(2);
      expect(tickers).toContain('AAPL');
      expect(tickers).toContain('NVDA');
    });

    it('returns empty array when no mentions', async () => {
      const tickers = await activities.getDistinctMentionTickers();
      expect(tickers).toHaveLength(0);
    });
  });

  describe('prices (OHLCV)', () => {
    it('saves and retrieves full OHLCV price', async () => {
      const price = {
        ticker: 'AAPL',
        date: '2024-12-15',
        open: 150.00,
        high: 152.50,
        low: 149.50,
        close: 151.25,
        volume: 50000000,
        adjOpen: 150.00,
        adjHigh: 152.50,
        adjLow: 149.50,
        adjClose: 151.25,
        adjVolume: 50000000,
        divCash: 0.24,
        splitFactor: 1,
        fetchedAt: '2024-12-15T22:00:00.000Z',
      };

      await activities.savePrices([price]);
      const retrieved = await activities.getPrice('AAPL', '2024-12-15');

      expect(retrieved).not.toBeNull();
      expect(retrieved?.adjClose).toBe(151.25);
      expect(retrieved?.volume).toBe(50000000);
      expect(retrieved?.divCash).toBe(0.24);
    });

    it('upserts prices correctly (no duplicates)', async () => {
      const price1 = {
        ticker: 'AAPL',
        date: '2024-12-15',
        open: 150.00,
        high: 152.50,
        low: 149.50,
        close: 151.25,
        volume: 50000000,
        adjOpen: 150.00,
        adjHigh: 152.50,
        adjLow: 149.50,
        adjClose: 151.25,
        adjVolume: 50000000,
        divCash: 0,
        splitFactor: 1,
        fetchedAt: '2024-12-15T22:00:00.000Z',
      };

      const price2 = { ...price1, close: 152.00, adjClose: 152.00 };

      await activities.savePrices([price1]);
      await activities.savePrices([price2]);

      const count = db.prepare('SELECT COUNT(*) as cnt FROM prices WHERE ticker = ?').get('AAPL') as { cnt: number };
      expect(count.cnt).toBe(1);

      const retrieved = await activities.getPrice('AAPL', '2024-12-15');
      expect(retrieved?.adjClose).toBe(152.00); // Updated value
    });
  });

  describe('OutcomeV2 operations', () => {
    it('saves and retrieves outcome with all fields', async () => {
      // Setup: create channel, video, mention
      await activities.upsertChannel({
        id: 'ch1',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v1',
        channelId: 'ch1',
        title: 'Test Video',
        publishedAt: '2024-06-01T12:00:00Z',
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v1',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-06-01',
      });

      const outcome: Omit<OutcomeV2, 'id'> = {
        mentionId,
        windowDays: 30,
        priceAtMention: 150.0,
        priceAtWindow: 165.0,
        spyAtMention: 500.0,
        spyAtWindow: 515.0,
        tickerReturn: 0.10,
        spyReturn: 0.03,
        excessReturn: 0.07,
        hit: true,
        thresholdUsed: 0.026,
        status: 'validated',
        mentionDate: '2024-06-01',
        windowDate: '2024-07-01',
        scoredAt: new Date().toISOString(),
      };

      await activities.saveOutcomeV2(outcome);

      const retrieved = await activities.getOutcomesForMention(mentionId);
      expect(retrieved).toHaveLength(1);
      expect(retrieved[0].windowDays).toBe(30);
      expect(retrieved[0].excessReturn).toBeCloseTo(0.07, 4);
      expect(retrieved[0].hit).toBe(true);
      expect(retrieved[0].status).toBe('validated');
    });

    it('enforces unique constraint on (mention_id, window_days)', async () => {
      // Setup already done in previous test or do fresh setup
      await activities.upsertChannel({
        id: 'ch2',
        name: 'Test Channel 2',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v2',
        channelId: 'ch2',
        title: 'Test Video 2',
        publishedAt: '2024-06-01T12:00:00Z',
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v2',
        ticker: 'MSFT',
        sentiment: 'bearish',
        confidence: 0.7,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-06-01',
      });

      const outcome: Omit<OutcomeV2, 'id'> = {
        mentionId,
        windowDays: 7,
        priceAtMention: 400.0,
        priceAtWindow: 380.0,
        spyAtMention: 500.0,
        spyAtWindow: 510.0,
        tickerReturn: -0.05,
        spyReturn: 0.02,
        excessReturn: -0.07,
        hit: true,
        thresholdUsed: 0.0125,
        status: 'validated',
        mentionDate: '2024-06-01',
        windowDate: '2024-06-08',
        scoredAt: new Date().toISOString(),
      };

      await activities.saveOutcomeV2(outcome);

      // Second save with different data should upsert
      const updatedOutcome = { ...outcome, hit: false, excessReturn: -0.01 };
      await activities.saveOutcomeV2(updatedOutcome);

      const retrieved = await activities.getOutcomesForMention(mentionId);
      expect(retrieved).toHaveLength(1);
      expect(retrieved[0].hit).toBe(false); // Updated value
    });

    it('saves multiple windows for same mention', async () => {
      await activities.upsertChannel({
        id: 'ch3',
        name: 'Test Channel 3',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v3',
        channelId: 'ch3',
        title: 'Test Video 3',
        publishedAt: '2024-01-01T12:00:00Z',
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v3',
        ticker: 'NVDA',
        sentiment: 'bullish',
        confidence: 0.9,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-01-01',
      });

      const baseOutcome = {
        mentionId,
        priceAtMention: 500.0,
        spyAtMention: 470.0,
        status: 'validated' as const,
        mentionDate: '2024-01-01',
        scoredAt: new Date().toISOString(),
      };

      await activities.saveOutcomesV2([
        { ...baseOutcome, windowDays: 7, priceAtWindow: 520, spyAtWindow: 475, tickerReturn: 0.04, spyReturn: 0.01, excessReturn: 0.03, hit: true, thresholdUsed: 0.0125, windowDate: '2024-01-08' },
        { ...baseOutcome, windowDays: 30, priceAtWindow: 550, spyAtWindow: 485, tickerReturn: 0.10, spyReturn: 0.03, excessReturn: 0.07, hit: true, thresholdUsed: 0.026, windowDate: '2024-01-31' },
        { ...baseOutcome, windowDays: 90, priceAtWindow: 600, spyAtWindow: 500, tickerReturn: 0.20, spyReturn: 0.06, excessReturn: 0.14, hit: true, thresholdUsed: 0.045, windowDate: '2024-04-01' },
      ]);

      const retrieved = await activities.getOutcomesForMention(mentionId);
      expect(retrieved).toHaveLength(3);
      expect(retrieved.map(o => o.windowDays).sort((a, b) => a - b)).toEqual([7, 30, 90]);
    });

    it('gets scored windows for a mention', async () => {
      await activities.upsertChannel({
        id: 'ch4',
        name: 'Test Channel 4',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v4',
        channelId: 'ch4',
        title: 'Test Video 4',
        publishedAt: '2024-01-01T12:00:00Z',
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v4',
        ticker: 'GOOGL',
        sentiment: 'bullish',
        confidence: 0.85,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-01-01',
      });

      const baseOutcome = {
        mentionId,
        priceAtMention: 140.0,
        spyAtMention: 470.0,
        status: 'validated' as const,
        mentionDate: '2024-01-01',
        scoredAt: new Date().toISOString(),
      };

      await activities.saveOutcomesV2([
        { ...baseOutcome, windowDays: 7, priceAtWindow: 145, spyAtWindow: 475, tickerReturn: 0.036, spyReturn: 0.011, excessReturn: 0.025, hit: true, thresholdUsed: 0.0125, windowDate: '2024-01-08' },
        { ...baseOutcome, windowDays: 30, priceAtWindow: 150, spyAtWindow: 485, tickerReturn: 0.071, spyReturn: 0.032, excessReturn: 0.039, hit: true, thresholdUsed: 0.026, windowDate: '2024-01-31' },
      ]);

      const scoredWindows = await activities.getScoredWindowsForMention(mentionId);
      expect(scoredWindows).toHaveLength(2);
      expect(scoredWindows.sort((a, b) => a - b)).toEqual([7, 30]);
    });
  });

  describe('getMentionsWithPendingValidation', () => {
    it('returns mentions with unscored mature windows', async () => {
      // Setup: channel, video, mention from 40 days ago
      await activities.upsertChannel({
        id: 'ch-pending',
        name: 'Pending Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v-pending',
        channelId: 'ch-pending',
        title: 'Old Video',
        publishedAt: '2024-11-01T12:00:00Z', // ~40+ days before Dec 15
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v-pending',
        ticker: 'TSLA',
        sentiment: 'bullish',
        confidence: 0.85,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-11-01',
      });

      // Query as of Dec 15 - 7d and 30d should be mature
      const pending = await activities.getMentionsWithPendingValidation('2024-12-15');

      const tslaMention = pending.find(p => p.mentionId === mentionId);
      expect(tslaMention).toBeDefined();
      expect(tslaMention?.ticker).toBe('TSLA');
      expect(tslaMention?.sentiment).toBe('bullish');
      expect(tslaMention?.mentionDate).toBe('2024-11-01');
    });

    it('excludes mentions with all windows scored', async () => {
      await activities.upsertChannel({
        id: 'ch-scored',
        name: 'Scored Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v-scored',
        channelId: 'ch-scored',
        title: 'Scored Video',
        publishedAt: '2024-11-01T12:00:00Z',
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v-scored',
        ticker: 'AMD',
        sentiment: 'bearish',
        confidence: 0.7,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-11-01',
      });

      // Score all mature windows (7 and 30)
      await activities.saveOutcomesV2([
        { mentionId, windowDays: 7, priceAtMention: 100, priceAtWindow: 95, spyAtMention: 500, spyAtWindow: 510, tickerReturn: -0.05, spyReturn: 0.02, excessReturn: -0.07, hit: true, thresholdUsed: 0.0125, status: 'validated', mentionDate: '2024-11-01', windowDate: '2024-11-08', scoredAt: new Date().toISOString() },
        { mentionId, windowDays: 30, priceAtMention: 100, priceAtWindow: 90, spyAtMention: 500, spyAtWindow: 515, tickerReturn: -0.10, spyReturn: 0.03, excessReturn: -0.13, hit: true, thresholdUsed: 0.026, status: 'validated', mentionDate: '2024-11-01', windowDate: '2024-12-01', scoredAt: new Date().toISOString() },
      ]);

      // Query as of Dec 15 - AMD should be excluded (all mature windows scored)
      const pending = await activities.getMentionsWithPendingValidation('2024-12-15');

      const amdMention = pending.find(p => p.mentionId === mentionId);
      expect(amdMention).toBeUndefined();
    });

    it('excludes recent mentions with no mature windows', async () => {
      await activities.upsertChannel({
        id: 'ch-recent',
        name: 'Recent Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'v-recent',
        channelId: 'ch-recent',
        title: 'Recent Video',
        publishedAt: '2024-12-14T12:00:00Z', // 1 day before query date
        transcript: 'test',
        processedAt: null,
      });
      const mentionId = await activities.saveMention({
        videoId: 'v-recent',
        ticker: 'META',
        sentiment: 'bullish',
        confidence: 0.9,
        extractedAt: new Date().toISOString(),
        mentionDate: '2024-12-14',
      });

      // Query as of Dec 15 - no windows mature yet
      const pending = await activities.getMentionsWithPendingValidation('2024-12-15');

      const metaMention = pending.find(p => p.mentionId === mentionId);
      expect(metaMention).toBeUndefined();
    });
  });
});
