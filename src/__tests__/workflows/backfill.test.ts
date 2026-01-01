import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { backfillWorkflow } from '../../workflows/backfill.js';
import { VALIDATION_WINDOWS } from '../../lib/schema.js';

describe('backfillWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches historical videos and processes them', async () => {
    const savedVideos: any[] = [];
    const savedMentions: any[] = [];
    const savedOutcomes: any[] = [];

    const activities = {
      upsertChannel: async () => {},
      listChannelVideosInRange: async () => [
        {
          id: 'vid1',
          title: 'Old Video',
          channelId: 'UC123',
          publishedAt: '2024-06-01T00:00:00.000Z',
          duration: 600,
        },
      ],
      getVideo: async (id: string) => savedVideos.find((v) => v.id === id) || null,
      saveVideo: async (video: any) => {
        savedVideos.push(video);
      },
      getVideoTranscript: async () => ({
        videoId: 'vid1',
        text: 'NVDA is a great stock to buy',
        language: 'en',
      }),
      extractMentionsFromTranscript: async () => [
        { ticker: 'NVDA', sentiment: 'bullish', confidence: 0.8, reasoning: 'Strong buy' },
      ],
      saveMentions: async (mentions: any[]) => {
        const ids: number[] = [];
        mentions.forEach((m, i) => {
          const id = i + 1;
          savedMentions.push({ ...m, id });
          ids.push(id);
        });
        return ids;
      },
      markVideoProcessed: async () => {},
      fetchPriceRange: async () => [
        { ticker: 'NVDA', date: '2024-06-01', close: 100 },
        { ticker: 'NVDA', date: '2024-06-15', close: 108 }, // +8%
      ],
      savePrices: async () => {},
      getPrice: async (ticker: string, date: string) => {
        // Prices for all windows from 2024-06-01
        const prices: Record<string, number> = {
          '2024-06-01': 100,
          '2024-06-08': 105,  // +7d
          '2024-06-15': 108,  // +14d
          '2024-07-01': 112,  // +30d
          '2024-08-30': 125,  // +90d
          '2024-11-28': 140,  // +180d
        };
        const close = prices[date];
        if (close) return { ticker, date, close };
        return null;
      },
      getSpyPrice: async (date: string) => {
        const prices: Record<string, number> = {
          '2024-06-01': 500,
          '2024-06-08': 502,
          '2024-06-15': 505,
          '2024-07-01': 510,
          '2024-08-30': 520,
          '2024-11-28': 535,
        };
        const close = prices[date];
        if (close) return { ticker: 'SPY', date, close };
        return null;
      },
      saveOutcomesV2: async (outcomes: any[]) => {
        savedOutcomes.push(...outcomes);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillWorkflow, {
        args: [{
          channelId: 'UC123',
          channelName: 'Test Channel',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          maxVideos: 100,
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test',
        workflowId: 'test-backfill-1',
      })
    );

    expect(result.videosProcessed).toBe(1);
    expect(result.mentionsExtracted).toBe(1);
    expect(result.mentionsScored).toBe(1);
    // Now creates outcomes for all VALIDATION_WINDOWS [7, 14, 30, 90, 180]
    expect(savedOutcomes).toHaveLength(VALIDATION_WINDOWS.length);
    // Check that all windows have outcomes
    for (const windowDays of VALIDATION_WINDOWS) {
      const outcome = savedOutcomes.find((o: any) => o.windowDays === windowDays);
      expect(outcome).toBeDefined();
      expect(outcome.status).toBe('validated');
    }
  });

  it('handles videos without transcripts', async () => {
    const activities = {
      upsertChannel: async () => {},
      listChannelVideosInRange: async () => [
        {
          id: 'vid1',
          title: 'No Transcript Video',
          channelId: 'UC123',
          publishedAt: '2024-06-01T00:00:00.000Z',
          duration: 600,
        },
      ],
      getVideo: async () => null,
      saveVideo: async () => {},
      getVideoTranscript: async () => ({
        videoId: 'vid1',
        text: null,
        language: 'en',
      }),
      markVideoProcessed: async () => {},
      // Activities needed by workflow but not called in this test path
      fetchPriceRange: async () => [],
      savePrices: async () => {},
      getPrice: async () => null,
      getSpyPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-no-transcript',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillWorkflow, {
        args: [{
          channelId: 'UC123',
          channelName: 'Test Channel',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          maxVideos: 100,
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test-no-transcript',
        workflowId: 'test-backfill-2',
      })
    );

    expect(result.videosProcessed).toBe(1);
    expect(result.videosWithoutTranscript).toBe(1);
    expect(result.mentionsExtracted).toBe(0);
  });

  it('skips already processed videos', async () => {
    const activities = {
      upsertChannel: async () => {},
      listChannelVideosInRange: async () => [
        {
          id: 'vid1',
          title: 'Already Processed',
          channelId: 'UC123',
          publishedAt: '2024-06-01T00:00:00.000Z',
          duration: 600,
        },
      ],
      getVideo: async () => ({
        id: 'vid1',
        channelId: 'UC123',
        title: 'Already Processed',
        publishedAt: '2024-06-01T00:00:00.000Z',
        transcript: 'Some transcript',
        processedAt: '2024-06-02T00:00:00.000Z', // Already processed
      }),
      // Activities needed by workflow but not called when video already processed
      saveVideo: async () => {},
      getVideoTranscript: async () => ({ videoId: 'vid1', text: null, language: 'en' }),
      extractMentionsFromTranscript: async () => [],
      saveMentions: async () => [],
      markVideoProcessed: async () => {},
      fetchPriceRange: async () => [],
      savePrices: async () => {},
      getPrice: async () => null,
      getSpyPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-skipped',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillWorkflow, {
        args: [{
          channelId: 'UC123',
          channelName: 'Test Channel',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          maxVideos: 100,
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test-skipped',
        workflowId: 'test-backfill-3',
      })
    );

    expect(result.videosSkipped).toBe(1);
    expect(result.videosProcessed).toBe(0);
  });

  it('creates outcomes for all VALIDATION_WINDOWS using V2 schema', async () => {
    // This test verifies that backfill creates outcomes for ALL windows [7, 14, 30, 90, 180]
    // using the saveOutcomesV2 activity

    const savedVideos: any[] = [];
    const savedMentions: any[] = [];
    const savedOutcomesV2: any[] = [];

    // Mock prices for all windows: video date 2024-06-01
    // Windows: +7d = 2024-06-08, +14d = 2024-06-15, +30d = 2024-07-01, +90d = 2024-08-30, +180d = 2024-11-28
    const priceData: Record<string, number> = {
      '2024-06-01': 100,  // T+0
      '2024-06-08': 105,  // T+7
      '2024-06-15': 108,  // T+14
      '2024-07-01': 112,  // T+30
      '2024-08-30': 125,  // T+90
      '2024-11-28': 140,  // T+180
    };

    // SPY prices for benchmark
    const spyData: Record<string, number> = {
      '2024-06-01': 500,
      '2024-06-08': 502,
      '2024-06-15': 505,
      '2024-07-01': 510,
      '2024-08-30': 520,
      '2024-11-28': 535,
    };

    const activities = {
      upsertChannel: async () => {},
      listChannelVideosInRange: async () => [
        {
          id: 'vid1',
          title: 'Multi-Window Test Video',
          channelId: 'UC123',
          publishedAt: '2024-06-01T12:00:00.000Z',
          duration: 600,
        },
      ],
      getVideo: async (id: string) => savedVideos.find((v) => v.id === id) || null,
      saveVideo: async (video: any) => {
        savedVideos.push(video);
      },
      getVideoTranscript: async () => ({
        videoId: 'vid1',
        text: 'NVDA is a great stock to buy',
        language: 'en',
      }),
      extractMentionsFromTranscript: async () => [
        { ticker: 'NVDA', sentiment: 'bullish', confidence: 0.8, reasoning: 'Strong buy' },
      ],
      saveMentions: async (mentions: any[]) => {
        const ids: number[] = [];
        mentions.forEach((m, i) => {
          const id = i + 1;
          savedMentions.push({ ...m, id });
          ids.push(id);
        });
        return ids;
      },
      markVideoProcessed: async () => {},
      fetchPriceRange: async (ticker: string, startDate: string, endDate: string) => {
        // Return prices for the full range
        return Object.entries(priceData).map(([date, close]) => ({ ticker, date, close }));
      },
      savePrices: async () => {},
      getPrice: async (ticker: string, date: string) => {
        const close = priceData[date];
        if (close) return { ticker, date, close };
        return null;
      },
      getSpyPrice: async (date: string) => {
        const close = spyData[date];
        if (close) return { ticker: 'SPY', date, close };
        return null;
      },
      // V2 saveOutcomesV2 - SHOULD be called with all windows
      saveOutcomesV2: async (outcomes: any[]) => {
        savedOutcomesV2.push(...outcomes);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-multiwindow',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillWorkflow, {
        taskQueue: 'test-multiwindow',
        args: [{
          channelId: 'UC123',
          channelName: 'Test Channel',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          maxVideos: 100,
          checkDays: 14,
          thresholdPct: 2,
        }],
        workflowId: 'test-backfill-multiwindow',
      })
    );

    expect(result.videosProcessed).toBe(1);
    expect(result.mentionsExtracted).toBe(1);

    // V2 outcomes should be created for ALL VALIDATION_WINDOWS
    expect(savedOutcomesV2.length).toBe(VALIDATION_WINDOWS.length);

    // 3. Each window should have an outcome
    for (const windowDays of VALIDATION_WINDOWS) {
      const outcome = savedOutcomesV2.find(o => o.windowDays === windowDays);
      expect(outcome).toBeDefined();
      expect(outcome.mentionId).toBe(1);
      expect(outcome.status).toBe('validated');
      // V2 schema includes SPY data for excess return calculation
      expect(outcome.spyAtMention).toBeDefined();
      expect(outcome.excessReturn).toBeDefined();
    }
  });
});
