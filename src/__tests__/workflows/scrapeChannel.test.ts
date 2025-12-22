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
      workflowsPath: new URL('../../../dist/workflows/scrapeChannel.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelWorkflow, {
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-1',
      })
    );

    expect(result.newVideosCount).toBe(1);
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
      workflowsPath: new URL('../../../dist/workflows/scrapeChannel.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelWorkflow, {
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-2',
      })
    );

    expect(result.newVideosCount).toBe(0);
    expect(savedVideos).toHaveLength(0);
  });
});
