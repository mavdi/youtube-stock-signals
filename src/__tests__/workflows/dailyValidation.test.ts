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
});
