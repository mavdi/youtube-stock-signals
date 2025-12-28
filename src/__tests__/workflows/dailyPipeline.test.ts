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
      // Feature build activities
      getMentionsForFeatureBuild: async () => {
        callOrder.push('getMentionsForFeatureBuild');
        return [];
      },
      buildPredictionFeatures: async () => ({}),
      savePredictionFeatures: async () => {},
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
    expect(result.featureBuild).toBeDefined();

    // Verify ordering: price sync before validation before aggregations before feature build
    const priceSyncIdx = callOrder.findIndex(c => c.includes('backfillPricesForTicker'));
    const validationIdx = callOrder.findIndex(c => c === 'getMentionsWithPendingValidation');
    const aggregationsIdx = callOrder.findIndex(c => c === 'getAllChannels');
    const featureBuildIdx = callOrder.findIndex(c => c === 'getMentionsForFeatureBuild');
    expect(priceSyncIdx).toBeLessThan(validationIdx);
    expect(validationIdx).toBeLessThan(aggregationsIdx);
    expect(aggregationsIdx).toBeLessThan(featureBuildIdx);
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
      // Feature build activities
      getMentionsForFeatureBuild: async () => [],
      buildPredictionFeatures: async () => ({}),
      savePredictionFeatures: async () => {},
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

  it('should run feature build as Phase 4', { timeout: 30000 }, async () => {
    const phases: string[] = [];

    const activities = {
      // Price sync activities
      getDistinctMentionTickers: async () => {
        phases.push('price-sync');
        return ['AAPL'];
      },
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        return { ticker, fetched: 1, startDate, endDate };
      },
      // Validation activities
      getMentionsWithPendingValidation: async () => {
        phases.push('validation');
        return [];
      },
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
      // Aggregation activities
      getAllChannels: async () => {
        phases.push('aggregations');
        return [];
      },
      calculateChannelFeatures: async () => ({}),
      saveChannelFeatures: async () => {},
      getActiveTickers: async () => [],
      calculateTickerAggregation: async () => ({}),
      saveTickerAggregation: async () => {},
      // Feature build activities (Phase 4)
      getMentionsForFeatureBuild: async () => {
        phases.push('feature-build');
        return [];
      },
      buildPredictionFeatures: async () => ({}),
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-feature-phase',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-06-14'],
        taskQueue: 'test-feature-phase',
        workflowId: 'test-pipeline-feature-phase',
      })
    );

    expect(result.success).toBe(true);
    expect(result.featureBuild).not.toBeNull();
    expect(phases).toContain('feature-build');
    // Verify Phase 4 runs after Phase 3
    const aggregationsIdx = phases.indexOf('aggregations');
    const featureBuildIdx = phases.indexOf('feature-build');
    expect(aggregationsIdx).toBeLessThan(featureBuildIdx);
  });

  it('should skip feature build on weekend', async () => {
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
      // Feature build activities should not be called on weekend
      getMentionsForFeatureBuild: async () => {
        throw new Error('Should not be called on weekend');
      },
      buildPredictionFeatures: async () => {
        throw new Error('Should not be called on weekend');
      },
      savePredictionFeatures: async () => {
        throw new Error('Should not be called on weekend');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline-weekend-feature',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-14'], // Saturday
        taskQueue: 'test-pipeline-weekend-feature',
        workflowId: 'test-pipeline-weekend-feature',
      })
    );

    expect(result.success).toBe(true);
    expect(result.priceSync?.skipped).toBe(true);
    expect(result.validation).toBeNull();
    expect(result.aggregations).toBeNull();
    expect(result.featureBuild).toBeNull();
  });

  it('should include feature build report in results', { timeout: 30000 }, async () => {
    const activities = {
      // Price sync activities
      getDistinctMentionTickers: async () => ['AAPL'],
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        return { ticker, fetched: 1, startDate, endDate };
      },
      // Validation activities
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
      // Feature build activities with real data
      getMentionsForFeatureBuild: async () => [1, 2, 3],
      buildPredictionFeatures: async (mentionId: number) => ({
        mentionId,
        ticker: 'AAPL',
        channelId: 'ch1',
        mentionDate: '2024-06-14',
      }),
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-feature-report',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-06-14'],
        taskQueue: 'test-feature-report',
        workflowId: 'test-pipeline-feature-report',
      })
    );

    expect(result.success).toBe(true);
    expect(result.featureBuild).not.toBeNull();
    expect(result.featureBuild?.date).toBe('2024-06-14');
    expect(result.featureBuild?.mentionsProcessed).toBe(3);
    expect(result.featureBuild?.errors).toHaveLength(0);
    expect(result.featureBuild?.skipped).toBe(false);
  });
});
