import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { backfillWorkflow } from '../../workflows/backfill.js';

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
        if (date === '2024-06-01') return { ticker, date, close: 100 };
        if (date === '2024-06-15') return { ticker, date, close: 108 };
        return null;
      },
      saveOutcome: async (outcome: any) => {
        savedOutcomes.push(outcome);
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
    expect(savedOutcomes).toHaveLength(1);
    expect(savedOutcomes[0].correct).toBe(true); // +8% > 2% threshold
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
        workflowId: 'test-backfill-3',
      })
    );

    expect(result.videosSkipped).toBe(1);
    expect(result.videosProcessed).toBe(0);
  });
});
