import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { backfillAllWorkflow } from '../../workflows/backfillAll.js';

describe('backfillAllWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('runs backfill for all configured channels', async () => {
    const activities = {
      loadChannelConfig: async () => [
        { id: 'UC1', name: 'Channel 1' },
        { id: 'UC2', name: 'Channel 2' },
      ],
      // Mock all backfill activities
      upsertChannel: async () => {},
      listChannelVideosInRange: async () => [],
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillAllWorkflow, {
        args: [{
          configPath: './config/channels.json',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          maxVideosPerChannel: 100,
          tiingoApiKey: 'test-key',
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test',
        workflowId: 'test-backfill-all-1',
      })
    );

    expect(result.channelsProcessed).toBe(2);
  });
});
