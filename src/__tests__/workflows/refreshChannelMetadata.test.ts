import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { refreshChannelMetadataWorkflow } from '../../workflows/refreshChannelMetadata.js';
import type { Channel } from '../../lib/schema.js';
import type { ChannelMetadata } from '../../activities/youtube.js';

describe('refreshChannelMetadataWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('should fetch and store metadata for all channels', async () => {
    const mockChannels: Channel[] = [
      {
        id: 'UC123',
        name: 'Test Channel 1',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
      {
        id: 'UC456',
        name: 'Test Channel 2',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: 500000,
        videoCount: 200,
        description: 'Old description',
        metadataUpdatedAt: '2024-01-01T00:00:00.000Z',
      },
    ];

    const updatedChannels: { channelId: string; metadata: ChannelMetadata }[] = [];

    const activities = {
      getAllChannels: async () => mockChannels,
      fetchChannelMetadata: async (channelId: string) => {
        if (channelId === 'UC123') {
          return {
            subscriberCount: 100000,
            videoCount: 50,
            description: 'Test channel about stocks',
          };
        }
        return {
          subscriberCount: 520000,
          videoCount: 205,
          description: 'Updated description',
        };
      },
      updateChannelMetadata: async (channelId: string, metadata: ChannelMetadata) => {
        updatedChannels.push({ channelId, metadata });
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshChannelMetadataWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-channel-metadata-1',
      })
    );

    expect(result.updated).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.channels).toEqual(['UC123', 'UC456']);
    expect(updatedChannels).toHaveLength(2);
    expect(updatedChannels[0].channelId).toBe('UC123');
    expect(updatedChannels[0].metadata.subscriberCount).toBe(100000);
    expect(updatedChannels[1].channelId).toBe('UC456');
    expect(updatedChannels[1].metadata.subscriberCount).toBe(520000);
  });

  it('should handle partial failures gracefully', async () => {
    const mockChannels: Channel[] = [
      {
        id: 'UC123',
        name: 'Test Channel 1',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
      {
        id: 'UC456',
        name: 'Test Channel 2',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
      {
        id: 'UC789',
        name: 'Test Channel 3',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
    ];

    const updatedChannels: string[] = [];

    const activities = {
      getAllChannels: async () => mockChannels,
      fetchChannelMetadata: async (channelId: string) => {
        if (channelId === 'UC456') {
          throw new Error('Failed to fetch metadata for UC456');
        }
        return {
          subscriberCount: 100000,
          videoCount: 50,
          description: 'Test description',
        };
      },
      updateChannelMetadata: async (channelId: string, metadata: ChannelMetadata) => {
        updatedChannels.push(channelId);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshChannelMetadataWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-channel-metadata-2',
      })
    );

    expect(result.updated).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.channels).toEqual(['UC123', 'UC789']);
    expect(updatedChannels).toHaveLength(2);
    expect(updatedChannels).toContain('UC123');
    expect(updatedChannels).toContain('UC789');
    expect(updatedChannels).not.toContain('UC456');
  });

  it('should handle empty channel list', async () => {
    const activities = {
      getAllChannels: async () => [],
      fetchChannelMetadata: async (channelId: string) => ({
        subscriberCount: null,
        videoCount: null,
        description: null,
      }),
      updateChannelMetadata: async (channelId: string, metadata: ChannelMetadata) => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshChannelMetadataWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-channel-metadata-3',
      })
    );

    expect(result.updated).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.channels).toEqual([]);
  });

  it('should handle updateChannelMetadata failures', async () => {
    const mockChannels: Channel[] = [
      {
        id: 'UC123',
        name: 'Test Channel 1',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
      {
        id: 'UC456',
        name: 'Test Channel 2',
        addedAt: '2024-01-01T00:00:00.000Z',
        subscriberCount: null,
        videoCount: null,
        description: null,
        metadataUpdatedAt: null,
      },
    ];

    const updatedChannels: string[] = [];

    const activities = {
      getAllChannels: async () => mockChannels,
      fetchChannelMetadata: async (channelId: string) => ({
        subscriberCount: 100000,
        videoCount: 50,
        description: 'Test description',
      }),
      updateChannelMetadata: async (channelId: string, metadata: ChannelMetadata) => {
        if (channelId === 'UC456') {
          throw new Error('Failed to update metadata for UC456');
        }
        updatedChannels.push(channelId);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshChannelMetadataWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-channel-metadata-4',
      })
    );

    expect(result.updated).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.channels).toEqual(['UC123']);
    expect(updatedChannels).toHaveLength(1);
    expect(updatedChannels).toContain('UC123');
    expect(updatedChannels).not.toContain('UC456');
  });
});
