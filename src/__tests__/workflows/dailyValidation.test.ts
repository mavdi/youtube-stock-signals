import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyValidationWorkflow } from '../../workflows/dailyValidation.js';
import type { PendingMention } from '../../activities/db.js';
import type { OutcomeV2 } from '../../lib/schema.js';

describe('dailyValidationWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('validates mentions with mature windows', async () => {
    const savedOutcomes: Omit<OutcomeV2, 'id'>[] = [];

    const activities = {
      getMentionsWithPendingValidation: async (): Promise<PendingMention[]> => [
        {
          mentionId: 1,
          ticker: 'AAPL',
          sentiment: 'bullish' as const,
          mentionDate: '2024-11-01',
          scoredWindows: [],
        },
      ],
      getScoredWindowsForMention: async () => [],
      getPrice: async (ticker: string, date: string) => {
        if (ticker === 'AAPL' && date === '2024-11-01') {
          return { ticker, date, adjClose: 150 };
        }
        if (ticker === 'AAPL' && date === '2024-11-08') {
          return { ticker, date, adjClose: 160 };
        }
        if (ticker === 'SPY' && date === '2024-11-01') {
          return { ticker, date, adjClose: 500 };
        }
        if (ticker === 'SPY' && date === '2024-11-08') {
          return { ticker, date, adjClose: 510 };
        }
        return null;
      },
      getClosestPrice: async () => null,
      saveOutcomesV2: async (outcomes: Omit<OutcomeV2, 'id'>[]) => {
        savedOutcomes.push(...outcomes);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-validation',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyValidationWorkflow, {
        args: ['2024-12-15'],
        taskQueue: 'test-validation',
        workflowId: 'test-validation-1',
      })
    );

    expect(result.mentionsProcessed).toBe(1);
    expect(savedOutcomes.length).toBeGreaterThan(0);
    expect(savedOutcomes[0].mentionId).toBe(1);
    expect(savedOutcomes[0].hit).toBe(true); // AAPL +6.67% vs SPY +2% = +4.67% excess > threshold
  });

  it('skips mentions with missing prices', async () => {
    const activities = {
      getMentionsWithPendingValidation: async (): Promise<PendingMention[]> => [
        {
          mentionId: 2,
          ticker: 'FAKE',
          sentiment: 'bullish' as const,
          mentionDate: '2024-11-01',
          scoredWindows: [],
        },
      ],
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-validation-2',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyValidationWorkflow, {
        args: ['2024-12-15'],
        taskQueue: 'test-validation-2',
        workflowId: 'test-validation-2',
      })
    );

    expect(result.mentionsProcessed).toBe(1);
    expect(result.windowsSkipped).toBeGreaterThan(0);
  });

  it('returns empty report when no pending validations', async () => {
    const activities = {
      getMentionsWithPendingValidation: async (): Promise<PendingMention[]> => [],
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-validation-3',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyValidationWorkflow, {
        args: ['2024-12-15'],
        taskQueue: 'test-validation-3',
        workflowId: 'test-validation-3',
      })
    );

    expect(result.mentionsProcessed).toBe(0);
    expect(result.windowsScored).toBe(0);
  });

  it('correctly calculates bullish hit with SPY baseline', async () => {
    const savedOutcomes: Omit<OutcomeV2, 'id'>[] = [];

    // AAPL: $150 → $157.50 (7d) → $165 (30d) = +5% (7d), +10% (30d)
    // SPY: $500 → $505 (7d) → $515 (30d) = +1% (7d), +3% (30d)
    // Excess: +4% (7d), +7% (30d)
    // 7d threshold at 15% vol ≈ 1.25%
    // 30d threshold at 15% vol ≈ 2.6%
    // Both should be hits

    const activities = {
      getMentionsWithPendingValidation: async (): Promise<PendingMention[]> => [
        {
          mentionId: 100,
          ticker: 'AAPL',
          sentiment: 'bullish' as const,
          mentionDate: '2024-11-01',
          scoredWindows: [],
        },
      ],
      getScoredWindowsForMention: async () => [],
      getPrice: async (ticker: string, date: string) => {
        const prices: Record<string, Record<string, number>> = {
          AAPL: { '2024-11-01': 150, '2024-11-08': 157.5, '2024-12-01': 165 },
          SPY: { '2024-11-01': 500, '2024-11-08': 505, '2024-12-01': 515 },
        };
        const adjClose = prices[ticker]?.[date];
        return adjClose ? { ticker, date, adjClose } : null;
      },
      getClosestPrice: async () => null,
      saveOutcomesV2: async (outcomes: Omit<OutcomeV2, 'id'>[]) => {
        savedOutcomes.push(...outcomes);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-validation-calc',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    await worker.runUntil(
      env.client.workflow.execute(dailyValidationWorkflow, {
        args: ['2024-12-15'],
        taskQueue: 'test-validation-calc',
        workflowId: 'test-validation-calc',
      })
    );

    // Should have 7d and 30d outcomes (both mature as of Dec 15)
    expect(savedOutcomes.length).toBe(2);

    const outcome7d = savedOutcomes.find(o => o.windowDays === 7);
    const outcome30d = savedOutcomes.find(o => o.windowDays === 30);

    // 7-day window verification
    expect(outcome7d).toBeDefined();
    expect(outcome7d?.tickerReturn).toBeCloseTo(0.05, 2); // 157.5/150 - 1 = 5%
    expect(outcome7d?.spyReturn).toBeCloseTo(0.01, 2); // 505/500 - 1 = 1%
    expect(outcome7d?.excessReturn).toBeCloseTo(0.04, 2); // 5% - 1% = 4%
    expect(outcome7d?.hit).toBe(true); // 4% > 1.25% threshold

    // 30-day window verification
    expect(outcome30d).toBeDefined();
    expect(outcome30d?.tickerReturn).toBeCloseTo(0.10, 2); // 165/150 - 1 = 10%
    expect(outcome30d?.spyReturn).toBeCloseTo(0.03, 2); // 515/500 - 1 = 3%
    expect(outcome30d?.excessReturn).toBeCloseTo(0.07, 2); // 10% - 3% = 7%
    expect(outcome30d?.hit).toBe(true); // 7% > 2.6% threshold
  });
});
