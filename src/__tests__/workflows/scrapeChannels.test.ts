import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scrapeChannelsWorkflow } from '../../workflows/scrapeChannels.js';

describe('scrapeChannelsWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  }, 30000);

  afterAll(async () => {
    await env.teardown();
  });

  it('spawns child workflows for each channel', async () => {
    const activities = {
      loadChannelConfig: async () => [
        { id: 'UC1', name: 'Channel 1' },
        { id: 'UC2', name: 'Channel 2' },
      ],
      listChannelVideos: async () => [],
      getLatestVideoDate: async () => null,
      saveVideo: async () => {},
      upsertChannel: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/index.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelsWorkflow, {
        args: [{ configPath: './config/channels.json', maxVideosPerChannel: 50, staggerMs: 0 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-all-1',
      })
    );

    expect(result.channelsProcessed).toBe(2);
  });
});
