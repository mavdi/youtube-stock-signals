import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { buildFeaturesWorkflow } from '../../workflows/buildFeatures.js';

describe('buildFeaturesWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('builds features for all channels', async () => {
    const savedFeatures: any[] = [];

    const activities = {
      getAllChannels: async () => [
        { id: 'UC1', name: 'Channel 1', addedAt: '2024-01-01' },
        { id: 'UC2', name: 'Channel 2', addedAt: '2024-01-01' },
      ],
      getMentionsWithOutcomesForChannel: async () => [
        { id: 1, ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, correct: true },
        { id: 2, ticker: 'NVDA', sentiment: 'bearish', confidence: 0.6, correct: false },
      ],
      getVideoCountForChannel: async () => 5,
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
        workflowId: 'test-build-features-1',
      })
    );

    expect(result.channelsProcessed).toBe(2);
    expect(savedFeatures).toHaveLength(2);
    expect(savedFeatures[0].channelId).toBe('UC1');
    expect(savedFeatures[0].accuracy7d).toBe(0.5); // 1/2 correct
  });

  it('handles channels with no data', async () => {
    const savedFeatures: any[] = [];

    const activities = {
      getAllChannels: async () => [
        { id: 'UC1', name: 'Empty Channel', addedAt: '2024-01-01' },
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
        workflowId: 'test-build-features-2',
      })
    );

    expect(result.channelsProcessed).toBe(1);
    expect(savedFeatures[0].accuracy7d).toBeNull();
    expect(savedFeatures[0].videos7d).toBe(0);
  });
});
