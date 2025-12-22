import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scoreAccuracyWorkflow } from '../../workflows/scoreAccuracy.js';

describe('scoreAccuracyWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('scores mentions with available price data', async () => {
    const savedOutcomes: any[] = [];

    const activities = {
      getUnscoredMentionsOlderThan: async () => [
        {
          id: 1,
          videoId: 'vid1',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.8,
          reasoning: null,
          extractedAt: '2024-12-01T00:00:00.000Z',
          videoPublishedAt: '2024-12-01T00:00:00.000Z',
        },
      ],
      getPrice: async (ticker: string, date: string) => {
        if (date === '2024-12-01') return { ticker, date, close: 150 };
        if (date === '2024-12-15') return { ticker, date, close: 156 }; // +4%
        return null;
      },
      saveOutcome: async (outcome: any) => {
        savedOutcomes.push(outcome);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scoreAccuracyWorkflow, {
        args: [{
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test',
        workflowId: 'test-score-1',
      })
    );

    expect(result.mentionsProcessed).toBe(1);
    expect(result.mentionsScored).toBe(1);
    expect(savedOutcomes).toHaveLength(1);
    expect(savedOutcomes[0].correct).toBe(true);
    expect(savedOutcomes[0].pctChange).toBeCloseTo(4.0);
  });

  it('skips mentions without price data', async () => {
    const activities = {
      getUnscoredMentionsOlderThan: async () => [
        {
          id: 1,
          videoId: 'vid1',
          ticker: 'INVALID',
          sentiment: 'bullish',
          confidence: 0.8,
          reasoning: null,
          extractedAt: '2024-12-01T00:00:00.000Z',
          videoPublishedAt: '2024-12-01T00:00:00.000Z',
        },
      ],
      getPrice: async () => null, // No price data
      saveOutcome: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scoreAccuracyWorkflow, {
        args: [{
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test',
        workflowId: 'test-score-2',
      })
    );

    expect(result.mentionsProcessed).toBe(1);
    expect(result.mentionsScored).toBe(0);
    expect(result.mentionsSkipped).toBe(1);
  });

  it('correctly scores bearish predictions', async () => {
    const savedOutcomes: any[] = [];

    const activities = {
      getUnscoredMentionsOlderThan: async () => [
        {
          id: 1,
          videoId: 'vid1',
          ticker: 'TSLA',
          sentiment: 'bearish',
          confidence: 0.7,
          reasoning: null,
          extractedAt: '2024-12-01T00:00:00.000Z',
          videoPublishedAt: '2024-12-01T00:00:00.000Z',
        },
      ],
      getPrice: async (ticker: string, date: string) => {
        if (date === '2024-12-01') return { ticker, date, close: 250 };
        if (date === '2024-12-15') return { ticker, date, close: 240 }; // -4%
        return null;
      },
      saveOutcome: async (outcome: any) => {
        savedOutcomes.push(outcome);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scoreAccuracyWorkflow, {
        args: [{
          checkDays: 14,
          thresholdPct: 2,
        }],
        taskQueue: 'test',
        workflowId: 'test-score-3',
      })
    );

    expect(savedOutcomes[0].correct).toBe(true);
    expect(savedOutcomes[0].pctChange).toBeCloseTo(-4.0);
  });
});
