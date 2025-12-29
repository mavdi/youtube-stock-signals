import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { extractVideoWorkflow } from '../../workflows/extractVideo.js';
import type { Video, Mention } from '../../lib/schema.js';
import type { ExtractionResult } from '../../lib/schema.js';

describe('extractVideoWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  }, 30000);

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches transcript, extracts mentions, and saves them', async () => {
    const mockVideo: Video = {
      id: 'video1',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: '2024-12-15T00:00:00.000Z',
      transcript: null,
      processedAt: null,
    };

    const mockTranscript = 'I think AAPL is going to moon. Also TSLA looks bearish.';

    const mockExtractionResult: ExtractionResult = [
      {
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        reasoning: 'Positive sentiment about price movement',
      },
      {
        ticker: 'TSLA',
        sentiment: 'bearish',
        confidence: 0.7,
        reasoning: 'Negative outlook',
      },
    ];

    const savedMentions: Omit<Mention, 'id'>[] = [];

    const activities = {
      getVideo: async (id: string) => mockVideo,
      getVideoTranscript: async (videoId: string) => ({
        videoId,
        text: mockTranscript,
      }),
      extractMentionsFromTranscript: async (videoId: string, transcript: string) =>
        mockExtractionResult,
      saveMentions: async (mentions: Omit<Mention, 'id'>[]) => {
        savedMentions.push(...mentions);
      },
      saveVideo: async (video: Video) => {},
      normalizeTicker: async (ticker: string) => ({
        original: ticker,
        normalized: ticker.toUpperCase(),
        valid: true,
        isEquity: true,
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'video1' }],
        taskQueue: 'test',
        workflowId: 'test-extract-1',
      })
    );

    expect(result.videoId).toBe('video1');
    expect(result.success).toBe(true);
    expect(result.hasTranscript).toBe(true);
    expect(result.mentionsExtracted).toBe(2);
    expect(result.skipped).toBeUndefined();
    expect(savedMentions).toHaveLength(2);
    expect(savedMentions[0].ticker).toBe('AAPL');
    expect(savedMentions[0].sentiment).toBe('bullish');
    expect(savedMentions[1].ticker).toBe('TSLA');
    expect(savedMentions[1].sentiment).toBe('bearish');
  });

  it('handles videos with no transcript', async () => {
    const mockVideo: Video = {
      id: 'video2',
      channelId: 'UC123',
      title: 'No Transcript Video',
      publishedAt: '2024-12-15T00:00:00.000Z',
      transcript: null,
      processedAt: null,
    };

    const savedMentions: Omit<Mention, 'id'>[] = [];

    const activities = {
      getVideo: async (id: string) => mockVideo,
      getVideoTranscript: async (videoId: string) => ({
        videoId,
        text: null,
      }),
      extractMentionsFromTranscript: async (videoId: string, transcript: string) => [],
      saveMentions: async (mentions: Omit<Mention, 'id'>[]) => {
        savedMentions.push(...mentions);
      },
      saveVideo: async (video: Video) => {},
      normalizeTicker: async (ticker: string) => ({
        original: ticker,
        normalized: ticker.toUpperCase(),
        valid: true,
        isEquity: true,
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'video2' }],
        taskQueue: 'test',
        workflowId: 'test-extract-2',
      })
    );

    expect(result.videoId).toBe('video2');
    expect(result.success).toBe(true);
    expect(result.hasTranscript).toBe(false);
    expect(result.mentionsExtracted).toBe(0);
    expect(savedMentions).toHaveLength(0);
  });

  it('handles videos with no stock mentions', async () => {
    const mockVideo: Video = {
      id: 'video3',
      channelId: 'UC123',
      title: 'Video with no mentions',
      publishedAt: '2024-12-15T00:00:00.000Z',
      transcript: null,
      processedAt: null,
    };

    const mockTranscript = 'This is just a general talk about markets with no specific stocks.';

    const savedMentions: Omit<Mention, 'id'>[] = [];

    const activities = {
      getVideo: async (id: string) => mockVideo,
      getVideoTranscript: async (videoId: string) => ({
        videoId,
        text: mockTranscript,
      }),
      extractMentionsFromTranscript: async (videoId: string, transcript: string) => [],
      saveMentions: async (mentions: Omit<Mention, 'id'>[]) => {
        savedMentions.push(...mentions);
      },
      saveVideo: async (video: Video) => {},
      normalizeTicker: async (ticker: string) => ({
        original: ticker,
        normalized: ticker.toUpperCase(),
        valid: true,
        isEquity: true,
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'video3' }],
        taskQueue: 'test',
        workflowId: 'test-extract-3',
      })
    );

    expect(result.videoId).toBe('video3');
    expect(result.success).toBe(true);
    expect(result.hasTranscript).toBe(true);
    expect(result.mentionsExtracted).toBe(0);
    expect(savedMentions).toHaveLength(0);
  });

  it('skips already processed videos', async () => {
    const mockVideo: Video = {
      id: 'video4',
      channelId: 'UC123',
      title: 'Already Processed Video',
      publishedAt: '2024-12-15T00:00:00.000Z',
      transcript: 'Some transcript',
      processedAt: '2024-12-16T00:00:00.000Z', // Already processed
    };

    const savedMentions: Omit<Mention, 'id'>[] = [];
    let transcriptFetched = false;

    const activities = {
      getVideo: async (id: string) => mockVideo,
      getVideoTranscript: async (videoId: string) => {
        transcriptFetched = true;
        return { videoId, text: 'Some transcript' };
      },
      extractMentionsFromTranscript: async (videoId: string, transcript: string) => [],
      saveMentions: async (mentions: Omit<Mention, 'id'>[]) => {
        savedMentions.push(...mentions);
      },
      saveVideo: async (video: Video) => {},
      normalizeTicker: async (ticker: string) => ({
        original: ticker,
        normalized: ticker.toUpperCase(),
        valid: true,
        isEquity: true,
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'video4' }],
        taskQueue: 'test',
        workflowId: 'test-extract-4',
      })
    );

    expect(result.videoId).toBe('video4');
    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
    expect(result.hasTranscript).toBe(true);
    expect(result.mentionsExtracted).toBe(0);
    expect(savedMentions).toHaveLength(0);
    expect(transcriptFetched).toBe(false);
  });

  it('should save mention_date derived from video published_at', async () => {
    const mockVideo: Video = {
      id: 'video5',
      channelId: 'UC123',
      title: 'Test Video for Date Derivation',
      publishedAt: '2024-06-15T14:30:00.000Z',
      transcript: null,
      processedAt: null,
    };

    const mockTranscript = 'NVDA looks bullish for next quarter. Price target $150.';

    const mockExtractionResult: ExtractionResult = [
      {
        ticker: 'NVDA',
        sentiment: 'bullish',
        confidence: 0.85,
        reasoning: 'Strong growth expected',
        prediction: 'Will reach $150',
        priceTarget: 150,
        timeframe: 'next quarter',
      },
    ];

    const savedMentions: Omit<Mention, 'id'>[] = [];

    const activities = {
      getVideo: async (id: string) => mockVideo,
      getVideoTranscript: async (videoId: string) => ({
        videoId,
        text: mockTranscript,
      }),
      extractMentionsFromTranscript: async (videoId: string, transcript: string) =>
        mockExtractionResult,
      saveMentions: async (mentions: Omit<Mention, 'id'>[]) => {
        savedMentions.push(...mentions);
      },
      saveVideo: async (video: Video) => {},
      normalizeTicker: async (ticker: string) => ({
        original: ticker,
        normalized: ticker.toUpperCase(),
        valid: true,
        isEquity: true,
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'video5' }],
        taskQueue: 'test',
        workflowId: 'test-extract-5',
      })
    );

    expect(result.success).toBe(true);
    expect(result.mentionsExtracted).toBe(1);
    expect(savedMentions).toHaveLength(1);

    // Verify the mention_date is derived from video publishedAt
    expect(savedMentions[0].mentionDate).toBe('2024-06-15');

    // Verify new fields are passed through from extraction
    expect(savedMentions[0].prediction).toBe('Will reach $150');
    expect(savedMentions[0].priceTarget).toBe(150);
    expect(savedMentions[0].timeframe).toBe('next quarter');
  });
});
