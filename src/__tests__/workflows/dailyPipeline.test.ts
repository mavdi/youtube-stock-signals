import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyPipelineWorkflow } from '../../workflows/dailyPipeline.js';
import type { BackfillResult } from '../../activities/prices.js';

describe('dailyPipelineWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('runs price sync then validation in sequence', async () => {
    const callOrder: string[] = [];

    const activities = {
      // Price sync activities
      getDistinctMentionTickers: async () => {
        callOrder.push('getDistinctMentionTickers');
        return ['AAPL'];
      },
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        callOrder.push(`backfillPricesForTicker:${ticker}`);
        return { ticker, fetched: 1, startDate, endDate };
      },
      // Validation activities
      getMentionsWithPendingValidation: async () => {
        callOrder.push('getMentionsWithPendingValidation');
        return [];
      },
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
      // Aggregation activities
      getAllChannels: async () => {
        callOrder.push('getAllChannels');
        return [];
      },
      calculateChannelFeatures: async () => ({}),
      saveChannelFeatures: async () => {},
      getActiveTickers: async () => {
        callOrder.push('getActiveTickers');
        return [];
      },
      calculateTickerAggregation: async () => ({}),
      saveTickerAggregation: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-pipeline',
        workflowId: 'test-pipeline-1',
      })
    );

    expect(result.success).toBe(true);
    expect(result.priceSync).toBeDefined();
    expect(result.validation).toBeDefined();
    expect(result.aggregations).toBeDefined();

    // Verify ordering: price sync before validation before aggregations
    const priceSyncIdx = callOrder.findIndex(c => c.includes('backfillPricesForTicker'));
    const validationIdx = callOrder.findIndex(c => c === 'getMentionsWithPendingValidation');
    const aggregationsIdx = callOrder.findIndex(c => c === 'getAllChannels');
    expect(priceSyncIdx).toBeLessThan(validationIdx);
    expect(validationIdx).toBeLessThan(aggregationsIdx);
  });

  it('skips all phases on weekend', async () => {
    const activities = {
      getDistinctMentionTickers: async () => {
        throw new Error('Should not be called on weekend');
      },
      backfillPricesForTicker: async (): Promise<BackfillResult> => {
        throw new Error('Should not be called on weekend');
      },
      getMentionsWithPendingValidation: async () => {
        throw new Error('Should not be called on weekend');
      },
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
      // Aggregation activities
      getAllChannels: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateChannelFeatures: async () => ({}),
      saveChannelFeatures: async () => {},
      getActiveTickers: async () => {
        throw new Error('Should not be called on weekend');
      },
      calculateTickerAggregation: async () => ({}),
      saveTickerAggregation: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline-weekend',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-14'], // Saturday
        taskQueue: 'test-pipeline-weekend',
        workflowId: 'test-pipeline-2',
      })
    );

    expect(result.success).toBe(true);
    expect(result.priceSync?.skipped).toBe(true);
    expect(result.validation).toBeNull();
  });

  it('reports failure if price sync fails', async () => {
    const activities = {
      getDistinctMentionTickers: async () => {
        throw new Error('Tiingo API down');
      },
      backfillPricesForTicker: async (): Promise<BackfillResult> => ({ ticker: '', fetched: 0, startDate: '', endDate: '' }),
      getMentionsWithPendingValidation: async () => [],
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
      // Aggregation activities
      getAllChannels: async () => [],
      calculateChannelFeatures: async () => ({}),
      saveChannelFeatures: async () => {},
      getActiveTickers: async () => [],
      calculateTickerAggregation: async () => ({}),
      saveTickerAggregation: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline-fail',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-pipeline-fail',
        workflowId: 'test-pipeline-3',
      })
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Tiingo API down');
  });
});
