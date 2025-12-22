import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scrapeChannelWorkflow } from '../../workflows/scrapeChannel.js';
import type { YouTubeVideo } from '../../lib/youtube-types.js';

describe('scrapeChannelWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  }, 30000);

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches new videos and saves them', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'New Video',
        channelId: 'UC123',
        publishedAt: '2024-12-15T00:00:00.000Z',
        duration: 1000,
      },
    ];

    const savedVideos: any[] = [];

    const activities = {
      listChannelVideos: async () => mockVideos,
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
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50, triggerExtraction: false }],
        taskQueue: 'test',
        workflowId: 'test-scrape-1',
      })
    );

    expect(result.newVideosCount).toBe(1);
    expect(result.extractionsTriggered).toBe(0);
    expect(savedVideos).toHaveLength(1);
    expect(savedVideos[0].id).toBe('vid1');
  });

  it('skips videos older than last scraped', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'old1',
        title: 'Old Video',
        channelId: 'UC123',
        publishedAt: '2024-11-01T00:00:00.000Z', // older than latest
        duration: 1000,
      },
    ];

    const savedVideos: any[] = [];

    const activities = {
      listChannelVideos: async () => mockVideos,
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
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50, triggerExtraction: false }],
        taskQueue: 'test',
        workflowId: 'test-scrape-2',
      })
    );

    expect(result.newVideosCount).toBe(0);
    expect(result.extractionsTriggered).toBe(0);
    expect(savedVideos).toHaveLength(0);
  });

  it('triggers extraction for new videos when enabled', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'New Video',
        channelId: 'UC123',
        publishedAt: '2024-12-15T00:00:00.000Z',
        duration: 1000,
      },
    ];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => null,
      saveVideo: async () => {},
      upsertChannel: async () => {},
      // Extraction activities (mocked for child workflow)
      getVideo: async () => ({
        id: 'vid1',
        channelId: 'UC123',
        title: 'New Video',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      }),
      getVideoTranscript: async () => ({ videoId: 'vid1', text: 'Some text' }),
      extractMentionsFromTranscript: async () => [],
      saveMentions: async () => {},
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
          triggerExtraction: true,
        }],
        taskQueue: 'test',
        workflowId: 'test-scrape-extract-1',
      })
    );

    expect(result.extractionsTriggered).toBe(1);
  });

  it('skips extraction when triggerExtraction is false', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'New Video',
        channelId: 'UC123',
        publishedAt: '2024-12-15T00:00:00.000Z',
        duration: 1000,
      },
    ];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => null,
      saveVideo: async () => {},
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
        workflowId: 'test-scrape-no-extract-1',
      })
    );

    expect(result.extractionsTriggered).toBe(0);
  });

  it('handles timezone-aware date comparison correctly', async () => {
    // Video published on Dec 21 at 11pm PT (next day in UTC)
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'Late Night Video',
        channelId: 'UC123',
        publishedAt: '2024-12-22T07:00:00.000Z', // 11pm PT on Dec 21
        duration: 1000,
      },
    ];

    const savedVideos: any[] = [];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => '2024-12-21T00:00:00.000Z', // Dec 21 midnight UTC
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
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50, triggerExtraction: false }],
        taskQueue: 'test',
        workflowId: 'test-scrape-timezone-1',
      })
    );

    // Video should be included because normalized date (2024-12-22) > latest normalized date (2024-12-21)
    expect(result.newVideosCount).toBe(1);
    expect(savedVideos).toHaveLength(1);
  });
});
