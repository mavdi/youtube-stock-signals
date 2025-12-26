import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { rebuildAggregationsWorkflow } from '../../workflows/rebuildAggregations.js';
import type { ChannelFeaturesRow, TickerAggregationRow } from '../../activities/aggregations.js';

describe('rebuildAggregationsWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('processes all non-weekend dates in range', async () => {
    const savedChannelFeatures: ChannelFeaturesRow[] = [];
    const savedTickerAggregations: TickerAggregationRow[] = [];

    const activities = {
      getAllChannels: async () => [{ id: 'ch1', name: 'Channel 1' }],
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
      getActiveTickers: async () => ['AAPL'],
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
      taskQueue: 'test-rebuild-1',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // Monday (2024-06-03) to Friday (2024-06-07) = 5 weekdays
    const result = await worker.runUntil(
      env.client.workflow.execute(rebuildAggregationsWorkflow, {
        args: ['2024-06-03', '2024-06-07'],
        taskQueue: 'test-rebuild-1',
        workflowId: 'test-rebuild-aggregations-1',
      })
    );

    expect(result.startDate).toBe('2024-06-03');
    expect(result.endDate).toBe('2024-06-07');
    expect(result.daysProcessed).toBe(5);
    expect(savedChannelFeatures).toHaveLength(5); // 1 channel x 5 days
    expect(savedTickerAggregations).toHaveLength(5); // 1 ticker x 5 days
  });

  it('skips weekends', async () => {
    const savedChannelFeatures: ChannelFeaturesRow[] = [];
    const savedTickerAggregations: TickerAggregationRow[] = [];

    const activities = {
      getAllChannels: async () => [{ id: 'ch1', name: 'Channel 1' }],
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
      getActiveTickers: async () => ['AAPL'],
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
      taskQueue: 'test-rebuild-2',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // Friday (2024-06-07) to Monday (2024-06-10) = only 2 weekdays (Sat/Sun skipped)
    const result = await worker.runUntil(
      env.client.workflow.execute(rebuildAggregationsWorkflow, {
        args: ['2024-06-07', '2024-06-10'],
        taskQueue: 'test-rebuild-2',
        workflowId: 'test-rebuild-aggregations-2',
      })
    );

    expect(result.daysProcessed).toBe(2); // Friday + Monday only
    expect(savedChannelFeatures).toHaveLength(2);
    expect(savedTickerAggregations).toHaveLength(2);
  });

  it('reports total snapshots created', async () => {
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
      getActiveTickers: async () => ['AAPL', 'MSFT'],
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
      taskQueue: 'test-rebuild-3',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // Single day (Monday 2024-06-03)
    const result = await worker.runUntil(
      env.client.workflow.execute(rebuildAggregationsWorkflow, {
        args: ['2024-06-03', '2024-06-03'],
        taskQueue: 'test-rebuild-3',
        workflowId: 'test-rebuild-aggregations-3',
      })
    );

    expect(result.channelSnapshots).toBe(2); // 2 channels x 1 day
    expect(result.tickerSnapshots).toBe(2);  // 2 tickers x 1 day
  });

  it('handles weekend-only range', async () => {
    const activities = {
      getAllChannels: async () => {
        throw new Error('Should not be called for weekend-only range');
      },
      calculateChannelFeatures: async (): Promise<ChannelFeaturesRow> => {
        throw new Error('Should not be called for weekend-only range');
      },
      saveChannelFeatures: async () => {
        throw new Error('Should not be called for weekend-only range');
      },
      getActiveTickers: async () => {
        throw new Error('Should not be called for weekend-only range');
      },
      calculateTickerAggregation: async (): Promise<TickerAggregationRow> => {
        throw new Error('Should not be called for weekend-only range');
      },
      saveTickerAggregation: async () => {
        throw new Error('Should not be called for weekend-only range');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-rebuild-4',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // Saturday (2024-06-08) to Sunday (2024-06-09)
    const result = await worker.runUntil(
      env.client.workflow.execute(rebuildAggregationsWorkflow, {
        args: ['2024-06-08', '2024-06-09'],
        taskQueue: 'test-rebuild-4',
        workflowId: 'test-rebuild-aggregations-4',
      })
    );

    expect(result.daysProcessed).toBe(0);
    expect(result.channelSnapshots).toBe(0);
    expect(result.tickerSnapshots).toBe(0);
  });
});

describe('getDateRange', () => {
  it('generates inclusive date range', async () => {
    const { getDateRange } = await import('../../workflows/rebuildAggregations.js');

    const dates = getDateRange('2024-06-03', '2024-06-05');

    expect(dates).toEqual(['2024-06-03', '2024-06-04', '2024-06-05']);
  });

  it('handles single day range', async () => {
    const { getDateRange } = await import('../../workflows/rebuildAggregations.js');

    const dates = getDateRange('2024-06-03', '2024-06-03');

    expect(dates).toEqual(['2024-06-03']);
  });

  it('handles end before start', async () => {
    const { getDateRange } = await import('../../workflows/rebuildAggregations.js');

    const dates = getDateRange('2024-06-05', '2024-06-03');

    expect(dates).toEqual([]);
  });
});
