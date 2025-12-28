import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyFeatureBuildWorkflow } from '../../workflows/dailyFeatureBuild.js';

describe('dailyFeatureBuildWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('should build features for all mentions', { timeout: 15000 }, async () => {
    const builtIds: number[] = [];

    const activities = {
      getMentionsForFeatureBuild: async () => [1, 2, 3],
      buildPredictionFeatures: async (mentionId: number) => {
        builtIds.push(mentionId);
        return {
          mentionId,
          ticker: 'AAPL',
          channelId: 'ch1',
          mentionDate: '2024-06-15',
          hit7d: null,
          hit30d: null,
          hit90d: null,
          hit180d: null,
          channelAccuracy7d: 0.5,
          channelAccuracy30d: 0.5,
          channelAccuracy90d: 0.5,
          channelAccuracyTrend: 0,
          channelVelocityTrend: 1,
          channelAvgConfidence30d: 0.5,
          channelVideos30d: 0,
          channelUniqueTickers30d: 0,
          tickerBullishRatio30d: 0.5,
          tickerMentionVelocity7d: 1,
          tickerWeightedConfidence30d: 0.5,
          tickerHitRate30d: 0.5,
          tickerUniqueChannels30d: 0,
          mentionConfidence: 0.8,
          mentionSentiment: 'bullish',
          channelTickerHitRate7d: null,
          channelTickerHitRate30d: null,
          channelTickerHitRate90d: null,
          channelTickerHitRate180d: null,
          channelTickerCount: 0,
          dayOfWeek: 6,
          isMonday: false,
          isFriday: false,
          dayOfMonth: 15,
          isMonthEnd: false,
          isMonthStart: false,
          spyReturn7d: null,
          spyRealizedVol20d: null,
          channelIsNew: true,
          tickerIsNew: true,
          channelSampleSize: 0,
          featuresBuiltAt: new Date().toISOString(),
        };
      },
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // 2024-06-14 is a Friday
    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-14'],
        taskQueue: 'test',
        workflowId: 'test-feature-build-1',
      })
    );

    expect(result.date).toBe('2024-06-14');
    expect(result.mentionsProcessed).toBe(3);
    expect(result.errors).toHaveLength(0);
    expect(builtIds).toEqual([1, 2, 3]);
  });

  it('should skip weekends', { timeout: 15000 }, async () => {
    const activities = {
      getMentionsForFeatureBuild: async () => {
        throw new Error('Should not be called');
      },
      buildPredictionFeatures: async () => {
        throw new Error('Should not be called');
      },
      savePredictionFeatures: async () => {
        throw new Error('Should not be called');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-weekend',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // 2024-06-16 is a Sunday
    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-16'],
        taskQueue: 'test-weekend',
        workflowId: 'test-feature-build-weekend',
      })
    );

    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('should handle errors gracefully and continue', { timeout: 15000 }, async () => {
    let callCount = 0;

    const activities = {
      getMentionsForFeatureBuild: async () => [1, 2, 3],
      buildPredictionFeatures: async (mentionId: number) => {
        callCount++;
        if (mentionId === 2) {
          throw new Error('Failed to build features');
        }
        return {
          mentionId,
          ticker: 'AAPL',
          channelId: 'ch1',
          mentionDate: '2024-06-15',
          hit7d: null,
          hit30d: null,
          hit90d: null,
          hit180d: null,
          channelAccuracy7d: 0.5,
          channelAccuracy30d: 0.5,
          channelAccuracy90d: 0.5,
          channelAccuracyTrend: 0,
          channelVelocityTrend: 1,
          channelAvgConfidence30d: 0.5,
          channelVideos30d: 0,
          channelUniqueTickers30d: 0,
          tickerBullishRatio30d: 0.5,
          tickerMentionVelocity7d: 1,
          tickerWeightedConfidence30d: 0.5,
          tickerHitRate30d: 0.5,
          tickerUniqueChannels30d: 0,
          mentionConfidence: 0.8,
          mentionSentiment: 'bullish',
          channelTickerHitRate7d: null,
          channelTickerHitRate30d: null,
          channelTickerHitRate90d: null,
          channelTickerHitRate180d: null,
          channelTickerCount: 0,
          dayOfWeek: 6,
          isMonday: false,
          isFriday: false,
          dayOfMonth: 15,
          isMonthEnd: false,
          isMonthStart: false,
          spyReturn7d: null,
          spyRealizedVol20d: null,
          channelIsNew: true,
          tickerIsNew: true,
          channelSampleSize: 0,
          featuresBuiltAt: new Date().toISOString(),
        };
      },
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-errors',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // 2024-06-14 is a Friday
    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-14'],
        taskQueue: 'test-errors',
        workflowId: 'test-feature-build-errors',
      })
    );

    expect(result.mentionsProcessed).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('mention 2');
    expect(callCount).toBe(3); // All attempted
  });
});
