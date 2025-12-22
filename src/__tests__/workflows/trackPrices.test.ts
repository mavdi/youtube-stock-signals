import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { trackPricesWorkflow } from '../../workflows/trackPrices.js';

describe('trackPricesWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches and saves prices for active tickers', async () => {
    const savedPrices: any[] = [];

    const activities = {
      getRecentMentionTickers: async () => ['AAPL', 'NVDA', 'TSLA'],
      fetchDailyPrices: async (tickers: string[], date: string) => [
        { ticker: 'AAPL', date, close: 150.25 },
        { ticker: 'NVDA', date, close: 450.00 },
        { ticker: 'TSLA', date, close: 250.75 },
      ],
      savePrices: async (prices: any[]) => {
        savedPrices.push(...prices);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(trackPricesWorkflow, {
        args: [{
          date: '2024-12-15',
          tiingoApiKey: 'test-key',
          lookbackDays: 30,
        }],
        taskQueue: 'test',
        workflowId: 'test-track-prices-1',
      })
    );

    expect(result.tickersProcessed).toBe(3);
    expect(result.pricesSaved).toBe(3);
    expect(savedPrices).toHaveLength(3);
  });

  it('handles empty ticker list', async () => {
    const activities = {
      getRecentMentionTickers: async () => [],
      fetchDailyPrices: async () => [],
      savePrices: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(trackPricesWorkflow, {
        args: [{
          date: '2024-12-15',
          tiingoApiKey: 'test-key',
          lookbackDays: 30,
        }],
        taskQueue: 'test',
        workflowId: 'test-track-prices-2',
      })
    );

    expect(result.tickersProcessed).toBe(0);
    expect(result.pricesSaved).toBe(0);
  });

  it('batches ticker requests to respect rate limits', async () => {
    const fetchCalls: string[][] = [];

    const activities = {
      getRecentMentionTickers: async () => Array.from({ length: 25 }, (_, i) => `TICK${i}`),
      fetchDailyPrices: async (tickers: string[], date: string) => {
        fetchCalls.push(tickers);
        return tickers.map((t) => ({ ticker: t, date, close: 100 }));
      },
      savePrices: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(trackPricesWorkflow, {
        args: [{
          date: '2024-12-15',
          tiingoApiKey: 'test-key',
          lookbackDays: 30,
          batchSize: 10,
          batchDelayMs: 0,
        }],
        taskQueue: 'test',
        workflowId: 'test-track-prices-3',
      })
    );

    // 25 tickers with batch size 10 = 3 batches
    expect(fetchCalls).toHaveLength(3);
    expect(fetchCalls[0]).toHaveLength(10);
    expect(fetchCalls[1]).toHaveLength(10);
    expect(fetchCalls[2]).toHaveLength(5);
  });
});
