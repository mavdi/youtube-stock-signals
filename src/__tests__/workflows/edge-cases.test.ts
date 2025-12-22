import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scrapeChannelWorkflow } from '../../workflows/scrapeChannel.js';
import { buildFeaturesWorkflow } from '../../workflows/buildFeatures.js';
import type { Video } from '../../lib/schema.js';

describe('edge cases', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  }, 30000);

  afterAll(async () => {
    await env.teardown();
  });

  describe('channel with zero videos in date range', () => {
    it('completes successfully when API returns empty array', async () => {
      const savedVideos: any[] = [];

      const activities = {
        listChannelVideos: async () => [], // No videos at all
        getLatestVideoDate: async () => '2024-12-01T00:00:00.000Z',
        saveVideo: async (video: any) => {
          savedVideos.push(video);
        },
        upsertChannel: async () => {},
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(scrapeChannelWorkflow, {
          args: [{
            channelId: 'UC_EMPTY',
            channelName: 'Empty Channel',
            maxVideos: 50,
            triggerExtraction: false,
          }],
          taskQueue: 'test',
          workflowId: 'test-edge-zero-videos',
        })
      );

      expect(result.newVideosCount).toBe(0);
      expect(result.extractionsTriggered).toBe(0);
      expect(savedVideos).toHaveLength(0);
    });

    it('completes successfully when channel has no videos in date range', async () => {
      const savedVideos: any[] = [];

      const activities = {
        listChannelVideos: async () => [
          // Videos exist but are all older than the latest date
          {
            id: 'old1',
            title: 'Old Video 1',
            channelId: 'UC123',
            publishedAt: '2024-11-01T00:00:00.000Z',
            duration: 1000,
          },
          {
            id: 'old2',
            title: 'Old Video 2',
            channelId: 'UC123',
            publishedAt: '2024-11-15T00:00:00.000Z',
            duration: 1000,
          },
        ],
        getLatestVideoDate: async () => '2024-12-01T00:00:00.000Z',
        saveVideo: async (video: any) => {
          savedVideos.push(video);
        },
        upsertChannel: async () => {},
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(scrapeChannelWorkflow, {
          args: [{
            channelId: 'UC123',
            channelName: 'Test Channel',
            maxVideos: 50,
            triggerExtraction: false,
          }],
          taskQueue: 'test',
          workflowId: 'test-edge-no-new-videos',
        })
      );

      expect(result.newVideosCount).toBe(0);
      expect(result.extractionsTriggered).toBe(0);
      expect(savedVideos).toHaveLength(0);
    });
  });

  describe('feature calculation with minimal data', () => {
    it('calculates features with single mention', async () => {
      const savedFeatures: any[] = [];

      const activities = {
        getAllChannels: async () => [
          { id: 'UC_SINGLE', name: 'Single Mention Channel', addedAt: '2024-01-01' },
        ],
        getMentionsWithOutcomesForChannel: async () => [
          { id: 1, ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, correct: true },
        ],
        getVideoCountForChannel: async () => 1,
        saveChannelFeatures: async (features: any) => {
          savedFeatures.push(features);
        },
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(buildFeaturesWorkflow, {
          args: [{ date: '2024-12-15' }],
          taskQueue: 'test',
          workflowId: 'test-edge-single-mention',
        })
      );

      expect(result.channelsProcessed).toBe(1);
      expect(savedFeatures).toHaveLength(1);
      expect(savedFeatures[0].accuracy7d).toBe(1.0); // 1/1 correct
      expect(savedFeatures[0].videos7d).toBe(1);
      expect(savedFeatures[0].mentionsPerVideo7d).toBe(1); // 1 mention / 1 video
      // Confidence-accuracy correlation is calculated on 30d window, not 7d
      // With only 1 mention, 30d correlation should be null (need at least 3)
      expect(savedFeatures[0].confidenceAccuracyCorr30d).toBeNull();
    });

    it('calculates features with two mentions', async () => {
      const savedFeatures: any[] = [];

      const activities = {
        getAllChannels: async () => [
          { id: 'UC_TWO', name: 'Two Mentions Channel', addedAt: '2024-01-01' },
        ],
        getMentionsWithOutcomesForChannel: async () => [
          { id: 1, ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, correct: true },
          { id: 2, ticker: 'NVDA', sentiment: 'bearish', confidence: 0.6, correct: false },
        ],
        getVideoCountForChannel: async () => 2,
        saveChannelFeatures: async (features: any) => {
          savedFeatures.push(features);
        },
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(buildFeaturesWorkflow, {
          args: [{ date: '2024-12-15' }],
          taskQueue: 'test',
          workflowId: 'test-edge-two-mentions',
        })
      );

      expect(result.channelsProcessed).toBe(1);
      expect(savedFeatures).toHaveLength(1);
      expect(savedFeatures[0].accuracy7d).toBe(0.5); // 1/2 correct
      expect(savedFeatures[0].videos7d).toBe(2);
      expect(savedFeatures[0].mentionsPerVideo7d).toBe(1); // 2 mentions / 2 videos
      // Correlation is calculated on 30d window - with only 2 mentions, should be null
      expect(savedFeatures[0].confidenceAccuracyCorr30d).toBeNull();
    });

    it('calculates correlation with exactly 3 mentions in 30d window', async () => {
      const savedFeatures: any[] = [];

      const threeMentions = [
        { id: 1, ticker: 'AAPL', sentiment: 'bullish', confidence: 0.9, correct: true },
        { id: 2, ticker: 'NVDA', sentiment: 'bullish', confidence: 0.7, correct: true },
        { id: 3, ticker: 'TSLA', sentiment: 'bearish', confidence: 0.3, correct: false },
      ];

      const activities = {
        getAllChannels: async () => [
          { id: 'UC_THREE', name: 'Three Mentions Channel', addedAt: '2024-01-01' },
        ],
        getMentionsWithOutcomesForChannel: async (channelId: string, startDate: string, endDate: string) => {
          // Return 3 mentions for 30d window, subset for 7d
          const thirtyDaysAgo = new Date('2024-12-15');
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
          const sevenDaysAgo = new Date('2024-12-15');
          sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

          if (startDate.includes('11-')) {
            // 30 day window
            return threeMentions;
          } else {
            // 7 day or other windows - return subset
            return threeMentions.slice(0, 2);
          }
        },
        getVideoCountForChannel: async () => 3,
        saveChannelFeatures: async (features: any) => {
          savedFeatures.push(features);
        },
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(buildFeaturesWorkflow, {
          args: [{ date: '2024-12-15' }],
          taskQueue: 'test',
          workflowId: 'test-edge-three-mentions',
        })
      );

      expect(result.channelsProcessed).toBe(1);
      expect(savedFeatures).toHaveLength(1);
      // With 3 data points in 30d window, correlation should be calculated
      // High confidence -> correct, low confidence -> incorrect = positive correlation
      expect(savedFeatures[0].confidenceAccuracyCorr30d).toBeGreaterThan(0);
    });
  });

  describe('empty data scenarios', () => {
    it('handles channel with zero videos and zero mentions', async () => {
      const savedFeatures: any[] = [];

      const activities = {
        getAllChannels: async () => [
          { id: 'UC_ZERO', name: 'Zero Data Channel', addedAt: '2024-01-01' },
        ],
        getMentionsWithOutcomesForChannel: async () => [],
        getVideoCountForChannel: async () => 0,
        saveChannelFeatures: async (features: any) => {
          savedFeatures.push(features);
        },
      };

      const worker = await Worker.create({
        connection: env.nativeConnection,
        taskQueue: 'test',
        workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
        activities,
      });

      const result = await worker.runUntil(
        env.client.workflow.execute(buildFeaturesWorkflow, {
          args: [{ date: '2024-12-15' }],
          taskQueue: 'test',
          workflowId: 'test-edge-zero-data',
        })
      );

      expect(result.channelsProcessed).toBe(1);
      expect(savedFeatures).toHaveLength(1);
      expect(savedFeatures[0].accuracy7d).toBeNull();
      expect(savedFeatures[0].videos7d).toBe(0);
      expect(savedFeatures[0].mentionsPerVideo7d).toBeNull();
      expect(savedFeatures[0].confidenceAccuracyCorr30d).toBeNull();
      expect(savedFeatures[0].sentimentRatio7d).toBeNull();
      expect(savedFeatures[0].avgConfidence7d).toBeNull();
    });
  });
});
