import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { ApplicationFailure } from '@temporalio/common';
import { backfillPricesWorkflow } from '../../workflows/backfillPrices.js';
import type { BackfillResult } from '../../activities/prices.js';

describe('backfillPricesWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('backfills prices for multiple tickers', { timeout: 15000 }, async () => {
    const backfillResults: BackfillResult[] = [];

    const activities = {
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        const result = { ticker, fetched: 10, startDate, endDate };
        backfillResults.push(result);
        return result;
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillPricesWorkflow, {
        args: [['AAPL', 'NVDA', 'SPY'], '2024-01-01', '2024-12-15'],
        taskQueue: 'test',
        workflowId: 'test-backfill-prices-1',
      })
    );

    expect(result.totalFetched).toBe(30); // 10 per ticker
    expect(result.totalFailed).toBe(0);
    expect(result.tickers).toHaveLength(3);
  });

  it('handles partial failures gracefully', async () => {
    let callCount = 0;

    const activities = {
      backfillPricesForTicker: async (
        ticker: string,
        startDate: string,
        endDate: string
      ): Promise<BackfillResult> => {
        callCount++;
        if (ticker === 'INVALID') {
          // Use ApplicationFailure with nonRetryable to prevent retries
          throw ApplicationFailure.nonRetryable('Ticker not found', 'TICKER_NOT_FOUND');
        }
        return { ticker, fetched: 5, startDate, endDate };
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-failure',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillPricesWorkflow, {
        args: [['AAPL', 'INVALID', 'SPY'], '2024-01-01', '2024-12-15'],
        taskQueue: 'test-failure',
        workflowId: 'test-backfill-prices-2',
      })
    );

    expect(result.totalFetched).toBe(10); // Only AAPL and SPY
    expect(result.totalFailed).toBe(1);
    expect(callCount).toBe(3); // All three attempted
  });

  it('returns empty report for empty ticker list', async () => {
    const activities = {
      backfillPricesForTicker: async (): Promise<BackfillResult> => {
        throw new Error('Should not be called');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-empty',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(backfillPricesWorkflow, {
        args: [[], '2024-01-01', '2024-12-15'],
        taskQueue: 'test-empty',
        workflowId: 'test-backfill-prices-3',
      })
    );

    expect(result.totalFetched).toBe(0);
    expect(result.totalFailed).toBe(0);
    expect(result.tickers).toHaveLength(0);
  });
});
