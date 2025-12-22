# Phase 3: LLM Extraction

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement Ollama activities and workflow for extracting stock mentions, sentiment, and confidence from video transcripts.

**Architecture:** Create activity that calls Ollama API with structured prompt, parses JSON response, validates with Zod, and saves extracted mentions to database.

**Tech Stack:** Ollama (local), Mistral 7B, Zod validation

**Prerequisites:** Phase 1 & 2 complete (database, YouTube scraping)

---

## Task 1: Create Ollama Activity

**Files:**
- Create: `src/activities/ollama.ts`
- Create: `src/__tests__/activities/ollama.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/ollama.test.ts`:
```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractMentionsFromTranscript } from '../../activities/ollama.js';

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('ollama activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractMentionsFromTranscript', () => {
    it('extracts multiple tickers from transcript', async () => {
      const ollamaResponse = {
        response: JSON.stringify([
          { ticker: 'NVDA', sentiment: 'bullish', confidence: 0.85, reasoning: 'Strong buy' },
          { ticker: 'AAPL', sentiment: 'bearish', confidence: 0.6, reasoning: 'Overvalued' },
        ]),
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ollamaResponse,
      });

      const result = await extractMentionsFromTranscript(
        'I think NVDA is a strong buy. AAPL looks overvalued.',
        'http://localhost:11434',
        'mistral'
      );

      expect(result).toHaveLength(2);
      expect(result[0].ticker).toBe('NVDA');
      expect(result[0].sentiment).toBe('bullish');
      expect(result[1].ticker).toBe('AAPL');
      expect(result[1].sentiment).toBe('bearish');
    });

    it('returns empty array when no tickers mentioned', async () => {
      const ollamaResponse = {
        response: '[]',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ollamaResponse,
      });

      const result = await extractMentionsFromTranscript(
        'The market is volatile today.',
        'http://localhost:11434',
        'mistral'
      );

      expect(result).toHaveLength(0);
    });

    it('normalizes ticker symbols to uppercase', async () => {
      const ollamaResponse = {
        response: JSON.stringify([
          { ticker: 'nvda', sentiment: 'bullish', confidence: 0.8, reasoning: 'Good' },
        ]),
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ollamaResponse,
      });

      const result = await extractMentionsFromTranscript(
        'nvda is great',
        'http://localhost:11434',
        'mistral'
      );

      expect(result[0].ticker).toBe('NVDA');
    });

    it('retries on malformed JSON and succeeds', async () => {
      // First call returns malformed JSON
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ response: 'not valid json' }),
        })
        // Second call (retry with fix prompt) returns valid JSON
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            response: JSON.stringify([
              { ticker: 'TSLA', sentiment: 'bullish', confidence: 0.7, reasoning: 'EV leader' },
            ]),
          }),
        });

      const result = await extractMentionsFromTranscript(
        'TSLA is great',
        'http://localhost:11434',
        'mistral'
      );

      expect(result).toHaveLength(1);
      expect(result[0].ticker).toBe('TSLA');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('returns empty array after max retries', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ response: 'always invalid' }),
      });

      const result = await extractMentionsFromTranscript(
        'TSLA is great',
        'http://localhost:11434',
        'mistral'
      );

      expect(result).toHaveLength(0);
    });

    it('filters out mentions with invalid sentiment', async () => {
      const ollamaResponse = {
        response: JSON.stringify([
          { ticker: 'NVDA', sentiment: 'bullish', confidence: 0.8, reasoning: 'Good' },
          { ticker: 'AMD', sentiment: 'neutral', confidence: 0.5, reasoning: 'Meh' }, // invalid
        ]),
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ollamaResponse,
      });

      const result = await extractMentionsFromTranscript(
        'NVDA and AMD analysis',
        'http://localhost:11434',
        'mistral'
      );

      expect(result).toHaveLength(1);
      expect(result[0].ticker).toBe('NVDA');
    });

    it('clamps confidence to 0-1 range', async () => {
      const ollamaResponse = {
        response: JSON.stringify([
          { ticker: 'NVDA', sentiment: 'bullish', confidence: 1.5, reasoning: 'Very confident' },
          { ticker: 'AMD', sentiment: 'bearish', confidence: -0.2, reasoning: 'Not confident' },
        ]),
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ollamaResponse,
      });

      const result = await extractMentionsFromTranscript(
        'NVDA and AMD',
        'http://localhost:11434',
        'mistral'
      );

      expect(result[0].confidence).toBe(1.0);
      expect(result[1].confidence).toBe(0.0);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/ollama.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/activities/ollama.ts`:
```typescript
import { z } from 'zod';
import type { ExtractionResult } from '../lib/schema.js';

const EXTRACTION_PROMPT = `Analyze this YouTube video transcript about stocks/investing.

Extract ALL stock mentions with sentiment. For each mention, provide:
- ticker: The stock ticker symbol (e.g., AAPL, TSLA)
- sentiment: "bullish" or "bearish"
- confidence: 0.0 to 1.0 (how confident the speaker seems)
- reasoning: Brief explanation (1 sentence)

Respond ONLY with valid JSON array. If no stocks mentioned, return [].

Example output:
[{"ticker": "NVDA", "sentiment": "bullish", "confidence": 0.85, "reasoning": "Speaker recommends buying ahead of earnings"}]

Transcript:
---
`;

const FIX_JSON_PROMPT = `Your previous response was not valid JSON. Please respond with ONLY a valid JSON array.
If there are no stock mentions, respond with exactly: []
Otherwise respond with an array like: [{"ticker": "AAPL", "sentiment": "bullish", "confidence": 0.8, "reasoning": "explanation"}]

Only respond with the JSON, no other text.`;

// Schema for parsing LLM response
const llmMentionSchema = z.object({
  ticker: z.string(),
  sentiment: z.string(),
  confidence: z.number(),
  reasoning: z.string().optional(),
});

interface OllamaResponse {
  response: string;
}

async function callOllama(
  prompt: string,
  host: string,
  model: string
): Promise<string> {
  const response = await fetch(`${host}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      stream: false,
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama request failed: ${response.status}`);
  }

  const data = (await response.json()) as OllamaResponse;
  return data.response;
}

function parseAndValidateMentions(jsonStr: string): ExtractionResult {
  const parsed = JSON.parse(jsonStr);

  if (!Array.isArray(parsed)) {
    throw new Error('Response is not an array');
  }

  const validMentions: ExtractionResult = [];

  for (const item of parsed) {
    try {
      const mention = llmMentionSchema.parse(item);

      // Validate sentiment
      if (mention.sentiment !== 'bullish' && mention.sentiment !== 'bearish') {
        continue; // Skip invalid sentiments
      }

      // Clamp confidence to 0-1
      const confidence = Math.max(0, Math.min(1, mention.confidence));

      validMentions.push({
        ticker: mention.ticker.toUpperCase().trim(),
        sentiment: mention.sentiment as 'bullish' | 'bearish',
        confidence,
        reasoning: mention.reasoning,
      });
    } catch {
      // Skip invalid items
      continue;
    }
  }

  return validMentions;
}

export async function extractMentionsFromTranscript(
  transcript: string,
  ollamaHost: string,
  ollamaModel: string,
  maxRetries = 2
): Promise<ExtractionResult> {
  const fullPrompt = EXTRACTION_PROMPT + transcript + '\n---';

  let lastResponse = '';

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const prompt = attempt === 0 ? fullPrompt : FIX_JSON_PROMPT;
      lastResponse = await callOllama(prompt, ollamaHost, ollamaModel);

      // Try to extract JSON from response (handle markdown code blocks)
      let jsonStr = lastResponse.trim();

      // Remove markdown code blocks if present
      if (jsonStr.startsWith('```')) {
        jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
      }

      return parseAndValidateMentions(jsonStr);
    } catch (error) {
      // Continue to retry
      if (attempt === maxRetries - 1) {
        console.error('Failed to parse LLM response after retries:', lastResponse);
        return [];
      }
    }
  }

  return [];
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/activities/ollama.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/ollama.ts src/__tests__/activities/ollama.test.ts
git commit -m "feat: add Ollama activity for extracting mentions from transcripts"
```

---

## Task 2: Create Prompts Module

**Files:**
- Create: `src/lib/prompts.ts`

**Step 1: Create prompts file**

Create `src/lib/prompts.ts`:
```typescript
export const EXTRACTION_SYSTEM_PROMPT = `You are a financial analyst assistant that extracts stock mentions and sentiment from YouTube video transcripts.

Your task is to identify:
1. Stock ticker symbols mentioned (use standard US market tickers)
2. Whether the speaker is bullish (positive/buy) or bearish (negative/sell) on each stock
3. How confident the speaker seems (0.0 = uncertain, 1.0 = very confident)
4. A brief reasoning for the sentiment

Rules:
- Only include stocks where the speaker expresses a clear opinion
- If a stock is mentioned without sentiment, skip it
- If sentiment is mixed or unclear, skip it
- Use uppercase ticker symbols (AAPL, not aapl)
- Confidence should reflect how strongly the speaker expresses their view`;

export const EXTRACTION_USER_PROMPT = (transcript: string) => `
Analyze this transcript and extract stock mentions with sentiment.

Respond with ONLY a valid JSON array. No other text.

Format:
[{"ticker": "AAPL", "sentiment": "bullish", "confidence": 0.85, "reasoning": "one sentence explanation"}]

If no stocks with clear sentiment are mentioned, respond with: []

Transcript:
---
${transcript}
---`;

export const FIX_JSON_PROMPT = `Your previous response was not valid JSON.

Respond with ONLY a valid JSON array, no other text:
- If stocks with sentiment found: [{"ticker": "AAPL", "sentiment": "bullish", "confidence": 0.8, "reasoning": "explanation"}]
- If no stocks found: []

JSON response:`;
```

**Step 2: Commit**

```bash
git add src/lib/prompts.ts
git commit -m "feat: add prompt templates for LLM extraction"
```

---

## Task 3: Create Extract Video Workflow

**Files:**
- Create: `src/workflows/extractVideo.ts`
- Create: `src/__tests__/workflows/extractVideo.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/extractVideo.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { extractVideoWorkflow } from '../../workflows/extractVideo.js';

describe('extractVideoWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches transcript, extracts mentions, and saves them', async () => {
    const savedMentions: any[] = [];
    let videoMarkedProcessed = false;

    const activities = {
      getVideo: async () => ({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Stock Analysis',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      }),
      getVideoTranscript: async () => ({
        videoId: 'vid123',
        text: 'I think NVDA is a strong buy right now.',
        language: 'en',
      }),
      saveVideo: async () => {},
      extractMentionsFromTranscript: async () => [
        { ticker: 'NVDA', sentiment: 'bullish', confidence: 0.85, reasoning: 'Strong buy' },
      ],
      saveMentions: async (mentions: any[]) => {
        savedMentions.push(...mentions);
      },
      markVideoProcessed: async () => {
        videoMarkedProcessed = true;
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'vid123', ollamaHost: 'http://localhost:11434', ollamaModel: 'mistral' }],
        taskQueue: 'test',
        workflowId: 'test-extract-1',
      })
    );

    expect(result.success).toBe(true);
    expect(result.mentionsExtracted).toBe(1);
    expect(savedMentions).toHaveLength(1);
    expect(savedMentions[0].ticker).toBe('NVDA');
    expect(videoMarkedProcessed).toBe(true);
  });

  it('handles videos with no transcript', async () => {
    const activities = {
      getVideo: async () => ({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Stock Analysis',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      }),
      getVideoTranscript: async () => ({
        videoId: 'vid123',
        text: null,
        language: 'en',
      }),
      saveVideo: async () => {},
      markVideoProcessed: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'vid123', ollamaHost: 'http://localhost:11434', ollamaModel: 'mistral' }],
        taskQueue: 'test',
        workflowId: 'test-extract-2',
      })
    );

    expect(result.success).toBe(true);
    expect(result.hasTranscript).toBe(false);
    expect(result.mentionsExtracted).toBe(0);
  });

  it('handles videos with no stock mentions', async () => {
    const savedMentions: any[] = [];

    const activities = {
      getVideo: async () => ({
        id: 'vid123',
        channelId: 'UC123',
        title: 'General Update',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      }),
      getVideoTranscript: async () => ({
        videoId: 'vid123',
        text: 'The market is volatile today. No specific recommendations.',
        language: 'en',
      }),
      saveVideo: async () => {},
      extractMentionsFromTranscript: async () => [],
      saveMentions: async (mentions: any[]) => {
        savedMentions.push(...mentions);
      },
      markVideoProcessed: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'vid123', ollamaHost: 'http://localhost:11434', ollamaModel: 'mistral' }],
        taskQueue: 'test',
        workflowId: 'test-extract-3',
      })
    );

    expect(result.success).toBe(true);
    expect(result.hasTranscript).toBe(true);
    expect(result.mentionsExtracted).toBe(0);
    expect(savedMentions).toHaveLength(0);
  });

  it('skips already processed videos', async () => {
    const activities = {
      getVideo: async () => ({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Already Processed',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: 'Some transcript',
        processedAt: '2024-12-16T00:00:00.000Z', // already processed
      }),
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/extractVideo.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(extractVideoWorkflow, {
        args: [{ videoId: 'vid123', ollamaHost: 'http://localhost:11434', ollamaModel: 'mistral' }],
        taskQueue: 'test',
        workflowId: 'test-extract-4',
      })
    );

    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/extractVideo.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/extractVideo.ts`:
```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type { Video, Mention } from '../lib/schema.js';
import type { YouTubeTranscript } from '../lib/youtube-types.js';
import type { ExtractionResult } from '../lib/schema.js';

interface ExtractActivities {
  getVideo(videoId: string): Promise<Video | null>;
  getVideoTranscript(videoId: string): Promise<YouTubeTranscript>;
  saveVideo(video: Video): Promise<void>;
  extractMentionsFromTranscript(
    transcript: string,
    ollamaHost: string,
    ollamaModel: string
  ): Promise<ExtractionResult>;
  saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<void>;
  markVideoProcessed(videoId: string, processedAt: string): Promise<void>;
}

const activities = proxyActivities<ExtractActivities>({
  startToCloseTimeout: '5m',
  retry: {
    maximumAttempts: 2,
    initialInterval: '10s',
  },
});

export interface ExtractVideoInput {
  videoId: string;
  ollamaHost: string;
  ollamaModel: string;
}

export interface ExtractVideoResult {
  videoId: string;
  success: boolean;
  skipped?: boolean;
  hasTranscript: boolean;
  mentionsExtracted: number;
  error?: string;
}

export async function extractVideoWorkflow(
  input: ExtractVideoInput
): Promise<ExtractVideoResult> {
  const { videoId, ollamaHost, ollamaModel } = input;

  log.info('Starting video extraction', { videoId });

  // Get video from database
  const video = await activities.getVideo(videoId);

  if (!video) {
    log.error('Video not found', { videoId });
    return {
      videoId,
      success: false,
      hasTranscript: false,
      mentionsExtracted: 0,
      error: 'Video not found',
    };
  }

  // Skip if already processed
  if (video.processedAt) {
    log.info('Video already processed, skipping', { videoId });
    return {
      videoId,
      success: true,
      skipped: true,
      hasTranscript: Boolean(video.transcript),
      mentionsExtracted: 0,
    };
  }

  // Fetch transcript if not already stored
  let transcript = video.transcript;

  if (!transcript) {
    log.info('Fetching transcript', { videoId });
    const transcriptResult = await activities.getVideoTranscript(videoId);
    transcript = transcriptResult.text;

    // Save transcript to video
    await activities.saveVideo({
      ...video,
      transcript,
    });
  }

  // If no transcript available, mark as processed and return
  if (!transcript) {
    log.info('No transcript available', { videoId });
    await activities.markVideoProcessed(videoId, new Date().toISOString());
    return {
      videoId,
      success: true,
      hasTranscript: false,
      mentionsExtracted: 0,
    };
  }

  log.info('Extracting mentions from transcript', { videoId, transcriptLength: transcript.length });

  // Extract mentions using LLM
  const extractedMentions = await activities.extractMentionsFromTranscript(
    transcript,
    ollamaHost,
    ollamaModel
  );

  log.info('Extracted mentions', { videoId, count: extractedMentions.length });

  // Save mentions if any
  if (extractedMentions.length > 0) {
    const mentions: Omit<Mention, 'id'>[] = extractedMentions.map((m) => ({
      videoId,
      ticker: m.ticker,
      sentiment: m.sentiment,
      confidence: m.confidence,
      reasoning: m.reasoning || null,
      extractedAt: new Date().toISOString(),
    }));

    await activities.saveMentions(mentions);
  }

  // Mark video as processed
  await activities.markVideoProcessed(videoId, new Date().toISOString());

  return {
    videoId,
    success: true,
    hasTranscript: true,
    mentionsExtracted: extractedMentions.length,
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/extractVideo.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/extractVideo.ts src/__tests__/workflows/extractVideo.test.ts
git commit -m "feat: add extractVideo workflow for LLM-based mention extraction"
```

---

## Task 4: Update Scrape Channel to Trigger Extraction

**Files:**
- Modify: `src/workflows/scrapeChannel.ts`
- Update: `src/__tests__/workflows/scrapeChannel.test.ts`

**Step 1: Update workflow to spawn extraction child workflows**

Update `src/workflows/scrapeChannel.ts`:
```typescript
import { proxyActivities, executeChild, log } from '@temporalio/workflow';
import type { YouTubeVideo } from '../lib/youtube-types.js';
import type { Video } from '../lib/schema.js';
import { extractVideoWorkflow } from './extractVideo.js';

// Activity interface for type safety
interface ScrapeActivities {
  listChannelVideos(channelId: string, maxVideos: number): Promise<YouTubeVideo[]>;
  getLatestVideoDate(channelId: string): Promise<string | null>;
  saveVideo(video: Video): Promise<void>;
  upsertChannel(channel: { id: string; name: string; addedAt: string }): Promise<void>;
}

const activities = proxyActivities<ScrapeActivities>({
  startToCloseTimeout: '2m',
  retry: {
    maximumAttempts: 3,
    initialInterval: '30s',
    backoffCoefficient: 2,
  },
});

export interface ScrapeChannelInput {
  channelId: string;
  channelName: string;
  maxVideos: number;
  ollamaHost?: string;
  ollamaModel?: string;
  triggerExtraction?: boolean;
}

export interface ScrapeChannelResult {
  channelId: string;
  videosFound: number;
  newVideosCount: number;
  extractionsTriggered: number;
}

export async function scrapeChannelWorkflow(
  input: ScrapeChannelInput
): Promise<ScrapeChannelResult> {
  const {
    channelId,
    channelName,
    maxVideos,
    ollamaHost = 'http://localhost:11434',
    ollamaModel = 'mistral',
    triggerExtraction = true,
  } = input;

  log.info('Starting channel scrape', { channelId, channelName });

  // Ensure channel exists in DB
  await activities.upsertChannel({
    id: channelId,
    name: channelName,
    addedAt: new Date().toISOString(),
  });

  // Get the latest video we've already scraped
  const latestDate = await activities.getLatestVideoDate(channelId);
  log.info('Latest video date', { channelId, latestDate });

  // Fetch videos from YouTube
  const videos = await activities.listChannelVideos(channelId, maxVideos);
  log.info('Fetched videos from YouTube', { channelId, count: videos.length });

  // Filter to only new videos
  const newVideos = latestDate
    ? videos.filter((v) => new Date(v.publishedAt) > new Date(latestDate))
    : videos;

  log.info('New videos to save', { channelId, count: newVideos.length });

  // Save each new video and trigger extraction
  let extractionsTriggered = 0;

  for (const video of newVideos) {
    await activities.saveVideo({
      id: video.id,
      channelId: video.channelId,
      title: video.title,
      publishedAt: video.publishedAt,
      transcript: null,
      processedAt: null,
    });

    // Trigger extraction workflow for each new video
    if (triggerExtraction) {
      try {
        await executeChild(extractVideoWorkflow, {
          args: [{
            videoId: video.id,
            ollamaHost,
            ollamaModel,
          }],
          workflowId: `extract-video-${video.id}-${Date.now()}`,
        });
        extractionsTriggered++;
      } catch (error) {
        log.error('Failed to trigger extraction', { videoId: video.id, error: String(error) });
      }
    }
  }

  return {
    channelId,
    videosFound: videos.length,
    newVideosCount: newVideos.length,
    extractionsTriggered,
  };
}
```

**Step 2: Update test**

Add to `src/__tests__/workflows/scrapeChannel.test.ts`:
```typescript
it('triggers extraction for new videos when enabled', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'New Video',
        channelId: 'UC123',
        publishedAt: '2024-12-15T00:00:00.000Z',
        duration: 1000,
      },
    ];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => null,
      saveVideo: async () => {},
      upsertChannel: async () => {},
      // Extraction activities (mocked for child workflow)
      getVideo: async () => ({ ...mockVideos[0], transcript: null, processedAt: null }),
      getVideoTranscript: async () => ({ videoId: 'vid1', text: 'Some text', language: 'en' }),
      extractMentionsFromTranscript: async () => [],
      saveMentions: async () => {},
      markVideoProcessed: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/scrapeChannel.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelWorkflow, {
        args: [{
          channelId: 'UC123',
          channelName: 'Test Channel',
          maxVideos: 50,
          triggerExtraction: true,
        }],
        taskQueue: 'test',
        workflowId: 'test-scrape-extract-1',
      })
    );

    expect(result.extractionsTriggered).toBe(1);
  });
```

**Step 3: Run tests**

Run:
```bash
npx vitest run src/__tests__/workflows/scrapeChannel.test.ts
```

Expected: PASS

**Step 4: Commit**

```bash
git add src/workflows/scrapeChannel.ts src/__tests__/workflows/scrapeChannel.test.ts
git commit -m "feat: integrate extraction into scrape workflow"
```

---

## Task 5: Update Activity Exports

**Files:**
- Modify: `src/activities/index.ts`

**Step 1: Update exports**

Update `src/activities/index.ts`:
```typescript
export { listChannelVideos, getVideoTranscript, loadChannelConfig } from './youtube.js';
export { createDbActivities, type DbActivities } from './db.js';
export { extractMentionsFromTranscript } from './ollama.js';
```

**Step 2: Commit**

```bash
git add src/activities/index.ts
git commit -m "chore: export Ollama activities"
```

---

## Task 6: Update Workflow Exports

**Files:**
- Modify: `src/workflows/index.ts`

**Step 1: Update exports**

Update `src/workflows/index.ts`:
```typescript
export { scrapeChannelWorkflow, type ScrapeChannelInput, type ScrapeChannelResult } from './scrapeChannel.js';
export { scrapeChannelsWorkflow, type ScrapeChannelsInput, type ScrapeChannelsResult } from './scrapeChannels.js';
export { extractVideoWorkflow, type ExtractVideoInput, type ExtractVideoResult } from './extractVideo.js';
```

**Step 2: Commit**

```bash
git add src/workflows/index.ts
git commit -m "chore: export extraction workflow"
```

---

## Phase 3 Complete

**Summary of what was built:**
- Ollama activity for calling LLM and extracting structured stock mentions
- JSON parsing with retry logic for malformed responses
- Validation and normalization of extracted data
- Prompt templates for extraction
- `extractVideoWorkflow` - fetches transcript, extracts mentions, saves to DB
- Integration with scrape workflow to auto-trigger extraction
- Comprehensive tests for all new functionality

**Next phase:** Phase 4 - Price Tracking (Tiingo activities and workflow)
