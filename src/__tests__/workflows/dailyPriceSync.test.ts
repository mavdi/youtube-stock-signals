import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyPriceSyncWorkflow } from '../../workflows/dailyPriceSync.js';
import type { BackfillResult } from '../../activities/prices.js';

describe('dailyPriceSyncWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches prices for mention tickers plus baselines', async () => {
    const backfilledTickers: string[] = [];

    const activities = {
      getDistinctMentionTickers: async () => ['AAPL', 'NVDA'],
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        backfilledTickers.push(ticker);
        return { ticker, fetched: 1, startDate, endDate };
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-16'], // Monday
        taskQueue: 'test',
        workflowId: 'test-daily-sync-1',
      })
    );

    // Should include AAPL, NVDA from mentions + SPY, QQQ baselines
    expect(backfilledTickers).toContain('AAPL');
    expect(backfilledTickers).toContain('NVDA');
    expect(backfilledTickers).toContain('SPY');
    expect(backfilledTickers).toContain('QQQ');
    expect(result.tickerCount).toBe(4);
    expect(result.skipped).toBe(false);
  });

  it('deduplicates tickers', async () => {
    const backfilledTickers: string[] = [];

    const activities = {
      getDistinctMentionTickers: async () => ['SPY', 'AAPL'], // SPY is also a baseline
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        backfilledTickers.push(ticker);
        return { ticker, fetched: 1, startDate, endDate };
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-dedup',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    await worker.runUntil(
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-dedup',
        workflowId: 'test-daily-sync-2',
      })
    );

    // SPY should only appear once
    expect(backfilledTickers.filter(t => t === 'SPY')).toHaveLength(1);
  });

  it('skips Saturday', async () => {
    const activities = {
      getDistinctMentionTickers: async () => ['AAPL'],
      backfillPricesForTicker: async (): Promise<BackfillResult> => {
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
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-14'], // Saturday
        taskQueue: 'test-saturday',
        workflowId: 'test-daily-sync-3',
      })
    );

    expect(result.tickerCount).toBe(0);
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('skips Sunday', async () => {
    const activities = {
      getDistinctMentionTickers: async () => ['AAPL'],
      backfillPricesForTicker: async (): Promise<BackfillResult> => {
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
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-15'], // Sunday
        taskQueue: 'test-sunday',
        workflowId: 'test-daily-sync-4',
      })
    );

    expect(result.tickerCount).toBe(0);
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('reports sync results with totals', async () => {
    const activities = {
      getDistinctMentionTickers: async () => ['AAPL'],
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        return { ticker, fetched: ticker === 'AAPL' ? 5 : 3, startDate, endDate };
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-totals',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-totals',
        workflowId: 'test-daily-sync-5',
      })
    );

    // AAPL(5) + SPY(3) + QQQ(3) = 11
    expect(result.totalFetched).toBe(11);
    expect(result.tickerCount).toBe(3);
  });

  it('tracks failed tickers', async () => {
    let callCount = 0;
    const activities = {
      getDistinctMentionTickers: async () => ['AAPL', 'INVALID'],
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        callCount++;
        if (ticker === 'INVALID') {
          // Return 0 fetched to indicate failure (ticker not found)
          return { ticker, fetched: 0, startDate, endDate };
        }
        return { ticker, fetched: 1, startDate, endDate };
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-failed',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPriceSyncWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-failed',
        workflowId: 'test-daily-sync-6',
      })
    );

    // AAPL, INVALID, SPY, QQQ = 4 tickers
    expect(callCount).toBe(4);
    expect(result.tickerCount).toBe(4);
  });
});
