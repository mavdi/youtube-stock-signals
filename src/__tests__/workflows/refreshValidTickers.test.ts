import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { refreshValidTickersWorkflow } from '../../workflows/refreshValidTickers.js';

describe('refreshValidTickersWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches tickers from Tiingo and upserts them', async () => {
    const upsertedTickers: any[] = [];

    const mockTickers = [
      { ticker: 'AAPL', name: null, exchange: 'NASDAQ', assetType: 'Stock', startDate: '2000-01-01', endDate: null },
      { ticker: 'NVDA', name: null, exchange: 'NASDAQ', assetType: 'Stock', startDate: '1999-01-22', endDate: null },
      { ticker: 'SPY', name: null, exchange: 'NYSE', assetType: 'ETF', startDate: '1993-01-29', endDate: null },
    ];

    const activities = {
      fetchTiingoSupportedTickers: async () => mockTickers,
      upsertValidTickers: async (tickers: any[]) => {
        upsertedTickers.push(...tickers);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshValidTickersWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-valid-tickers-1',
      })
    );

    expect(result.tickerCount).toBe(3);
    expect(result.stockCount).toBe(2); // Only AAPL and NVDA are stocks
    expect(result.refreshedAt).toBeDefined();
    expect(upsertedTickers).toHaveLength(3);
  });

  it('handles empty ticker list', async () => {
    const activities = {
      fetchTiingoSupportedTickers: async () => [],
      upsertValidTickers: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshValidTickersWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-valid-tickers-2',
      })
    );

    expect(result.tickerCount).toBe(0);
    expect(result.stockCount).toBe(0);
  });

  it('includes non-stocks in the upsert for validation purposes', async () => {
    const upsertedTickers: any[] = [];

    const mockTickers = [
      { ticker: 'AAPL', name: null, exchange: 'NASDAQ', assetType: 'Stock', startDate: '2000-01-01', endDate: null },
      { ticker: 'SPY', name: null, exchange: 'NYSE', assetType: 'ETF', startDate: '1993-01-29', endDate: null },
      { ticker: 'GLD', name: null, exchange: 'NYSE', assetType: 'ETF', startDate: '2004-11-18', endDate: null },
    ];

    const activities = {
      fetchTiingoSupportedTickers: async () => mockTickers,
      upsertValidTickers: async (tickers: any[]) => {
        upsertedTickers.push(...tickers);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(refreshValidTickersWorkflow, {
        args: [],
        taskQueue: 'test',
        workflowId: 'test-refresh-valid-tickers-3',
      })
    );

    expect(result.tickerCount).toBe(3);
    expect(result.stockCount).toBe(1); // Only AAPL is a stock
    expect(upsertedTickers).toHaveLength(3); // But all 3 should be upserted
  });
});
