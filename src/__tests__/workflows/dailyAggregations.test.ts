import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyAggregationsWorkflow } from '../../workflows/dailyAggregations.js';
import type { ChannelFeaturesRow, TickerAggregationRow } from '../../activities/aggregations.js';

describe('dailyAggregationsWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('processes all channels and active tickers', async () => {
    const savedChannelFeatures: ChannelFeaturesRow[] = [];
    const savedTickerAggregations: TickerAggregationRow[] = [];

    const activities = {
      getAllChannels: async () => [
        { id: 'ch1', name: 'Channel 1' },
        { id: 'ch2', name: 'Channel 2' },
      ],
      calculateChannelFeatures: async (channelId: string, date: string): Promise<ChannelFeaturesRow> => ({
        channelId,
        date,
        accuracy7d: 0.5,
        accuracy30d: 0.55,
        accuracy90d: 0.52,
        accuracy180d: 0.51,
        accuracyTrend: 0.03,
        videos7d: 3,
        videos30d: 10,
        videosPerDay7d: 0.43,
        videosPerDay30d: 0.33,
        velocityTrend: 1.3,
        mentionsPerVideo7d: 2.0,
        mentionsPerVideo30d: 1.8,
        avgConfidence7d: 0.75,
        avgConfidence30d: 0.72,
        confidenceAccuracyCorr30d: null,
        accuracyStddev30d: null,
        sentimentRatio7d: 0.6,
        uniqueTickers7d: 5,
        uniqueTickers30d: 12,
      }),
      saveChannelFeatures: async (features: ChannelFeaturesRow) => {
        savedChannelFeatures.push(features);
      },
      getActiveTickers: async () => ['AAPL', 'MSFT', 'TSLA'],
      calculateTickerAggregation: async (ticker: string, date: string): Promise<TickerAggregationRow> => ({
        ticker,
        date,
        mentionCount7d: 5,
        mentionCount30d: 15,
        mentionVelocity7d: 0.71,
        bullishRatio7d: 0.6,
        bullishRatio30d: 0.55,
        avgConfidence7d: 0.8,
        avgConfidence30d: 0.75,
        weightedAvgConfidence7d: 0.82,
        weightedAvgConfidence30d: 0.77,
        hitRate7d: null,
        hitRate30d: null,
        uniqueChannels7d: 3,
        uniqueChannels30d: 5,
      }),
      saveTickerAggregation: async (agg: TickerAggregationRow) => {
        savedTickerAggregations.push(agg);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-aggregations',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyAggregationsWorkflow, {
        args: ['2024-06-17'], // Monday
        taskQueue: 'test-aggregations',
        workflowId: 'test-daily-aggregations-1',
      })
    );

    expect(result.date).toBe('2024-06-17');
    expect(result.channelsProcessed).toBe(2);
    expect(result.tickersProcessed).toBe(3);
    expect(result.skipped).toBe(false);
    expect(savedChannelFeatures).toHaveLength(2);
    expect(savedChannelFeatures[0].channelId).toBe('ch1');
    expect(savedChannelFeatures[1].channelId).toBe('ch2');
    expect(savedTickerAggregations).toHaveLength(3);
    expect(savedTickerAggregations.map(a => a.ticker)).toEqual(['AAPL', 'MSFT', 'TSLA']);
  });

  it('skips Saturday', async () => {
    const activities = {
      getAllChannels: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateChannelFeatures: async (): Promise<ChannelFeaturesRow> => {
        throw new Error('Should not be called on weekend');
      },
      saveChannelFeatures: async () => {
        throw new Error('Should not be called on weekend');
      },
      getActiveTickers: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateTickerAggregation: async (): Promise<TickerAggregationRow> => {
        throw new Error('Should not be called on weekend');
      },
      saveTickerAggregation: async () => {
        throw new Error('Should not be called on weekend');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-saturday',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyAggregationsWorkflow, {
        args: ['2024-06-15'], // Saturday
        taskQueue: 'test-saturday',
        workflowId: 'test-daily-aggregations-2',
      })
    );

    expect(result.channelsProcessed).toBe(0);
    expect(result.tickersProcessed).toBe(0);
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('skips Sunday', async () => {
    const activities = {
      getAllChannels: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateChannelFeatures: async (): Promise<ChannelFeaturesRow> => {
        throw new Error('Should not be called on weekend');
      },
      saveChannelFeatures: async () => {
        throw new Error('Should not be called on weekend');
      },
      getActiveTickers: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateTickerAggregation: async (): Promise<TickerAggregationRow> => {
        throw new Error('Should not be called on weekend');
      },
      saveTickerAggregation: async () => {
        throw new Error('Should not be called on weekend');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-sunday',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyAggregationsWorkflow, {
        args: ['2024-06-16'], // Sunday
        taskQueue: 'test-sunday',
        workflowId: 'test-daily-aggregations-3',
      })
    );

    expect(result.channelsProcessed).toBe(0);
    expect(result.tickersProcessed).toBe(0);
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('handles empty channels and tickers', async () => {
    const activities = {
      getAllChannels: async () => [],
      calculateChannelFeatures: async (): Promise<ChannelFeaturesRow> => {
        throw new Error('Should not be called for empty channels');
      },
      saveChannelFeatures: async () => {
        throw new Error('Should not be called for empty channels');
      },
      getActiveTickers: async () => [],
      calculateTickerAggregation: async (): Promise<TickerAggregationRow> => {
        throw new Error('Should not be called for empty tickers');
      },
      saveTickerAggregation: async () => {
        throw new Error('Should not be called for empty tickers');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-empty',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyAggregationsWorkflow, {
        args: ['2024-06-17'], // Monday
        taskQueue: 'test-empty',
        workflowId: 'test-daily-aggregations-4',
      })
    );

    expect(result.channelsProcessed).toBe(0);
    expect(result.tickersProcessed).toBe(0);
    expect(result.skipped).toBe(false);
  });
});
