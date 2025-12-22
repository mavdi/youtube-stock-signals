import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import Database from 'better-sqlite3';
import { createDatabase } from '../../lib/db.js';
import {
  createDbActivities,
  type DbActivities,
} from '../../activities/db.js';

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
});
