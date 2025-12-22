# Phase 5: Accuracy Scoring

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement workflow that scores YouTuber prediction accuracy by comparing stock sentiment to actual price movements 14 days later.

**Architecture:** Daily cron workflow finds unscored mentions from 14+ days ago, fetches prices at mention date and 14 days later, calculates if 2% threshold was hit in predicted direction.

**Tech Stack:** Temporal workflows, SQLite

**Prerequisites:** Phase 1-4 complete (database, scraping, extraction, prices)

---

## Task 1: Add Database Methods for Scoring

**Files:**
- Modify: `src/activities/db.ts`
- Update: `src/__tests__/activities/db.test.ts`

**Step 1: Add tests for scoring-related methods**

Add to `src/__tests__/activities/db.test.ts`:
```typescript
describe('scoring', () => {
  beforeEach(async () => {
    await activities.upsertChannel({
      id: 'UC123',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    });

    // Create video from 20 days ago
    const videoDate = new Date();
    videoDate.setDate(videoDate.getDate() - 20);

    await activities.saveVideo({
      id: 'vid123',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: videoDate.toISOString(),
      transcript: 'Some transcript',
      processedAt: videoDate.toISOString(),
    });

    await activities.saveMentions([
      {
        videoId: 'vid123',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        reasoning: null,
        extractedAt: videoDate.toISOString(),
      },
    ]);
  });

  it('gets unscored mentions older than N days', async () => {
    const mentions = await activities.getUnscoredMentionsOlderThan(14);

    expect(mentions).toHaveLength(1);
    expect(mentions[0].ticker).toBe('AAPL');
  });

  it('gets video publish date for a mention', async () => {
    const mentions = await activities.getUnscoredMentionsOlderThan(14);
    const videoDate = await activities.getVideoPublishDate(mentions[0].videoId);

    expect(videoDate).toBeDefined();
  });

  it('saves and retrieves outcome', async () => {
    const mentions = await activities.getUnscoredMentionsOlderThan(14);

    await activities.saveOutcome({
      mentionId: mentions[0].id!,
      priceAtVideo: 150.00,
      priceAtCheck: 156.00,
      pctChange: 4.0,
      correct: true,
      scoredAt: new Date().toISOString(),
    });

    const outcome = await activities.getOutcome(mentions[0].id!);
    expect(outcome).not.toBeNull();
    expect(outcome?.correct).toBe(true);
    expect(outcome?.pctChange).toBe(4.0);
  });

  it('excludes already scored mentions', async () => {
    const mentions = await activities.getUnscoredMentionsOlderThan(14);

    await activities.saveOutcome({
      mentionId: mentions[0].id!,
      priceAtVideo: 150.00,
      priceAtCheck: 156.00,
      pctChange: 4.0,
      correct: true,
      scoredAt: new Date().toISOString(),
    });

    const unscoredAfter = await activities.getUnscoredMentionsOlderThan(14);
    expect(unscoredAfter).toHaveLength(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: FAIL - getUnscoredMentionsOlderThan is not a function

**Step 3: Add implementation to db.ts**

Add to `DbActivities` interface:
```typescript
getUnscoredMentionsOlderThan(days: number): Promise<(Mention & { videoPublishedAt: string })[]>;
getVideoPublishDate(videoId: string): Promise<string | null>;
```

Add statements:
```typescript
getUnscoredMentionsOlderThan: db.prepare(`
  SELECT m.*, v.published_at as video_published_at
  FROM mentions m
  JOIN videos v ON m.video_id = v.id
  LEFT JOIN outcomes o ON m.id = o.mention_id
  WHERE o.mention_id IS NULL
    AND v.published_at < datetime('now', '-' || ? || ' days')
`),
getVideoPublishDate: db.prepare(`
  SELECT published_at FROM videos WHERE id = ?
`),
```

Add implementations:
```typescript
async getUnscoredMentionsOlderThan(days: number) {
  const rows = stmts.getUnscoredMentionsOlderThan.all(days) as any[];
  return rows.map((row) => ({
    ...mapMention(row),
    videoPublishedAt: row.video_published_at,
  }));
},
async getVideoPublishDate(videoId: string) {
  const row = stmts.getVideoPublishDate.get(videoId) as { published_at: string } | undefined;
  return row?.published_at ?? null;
},
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat: add database methods for accuracy scoring"
```

---

## Task 2: Create Scoring Logic Module

**Files:**
- Create: `src/lib/scoring.ts`
- Create: `src/__tests__/lib/scoring.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/scoring.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import { calculateAccuracy, type ScoringInput } from '../../lib/scoring.js';

describe('scoring logic', () => {
  it('marks bullish call as correct when price rises above threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 103, // +3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
    expect(result.pctChange).toBeCloseTo(3.0);
  });

  it('marks bullish call as incorrect when price falls', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 97, // -3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
    expect(result.pctChange).toBeCloseTo(-3.0);
  });

  it('marks bullish call as incorrect when rise is below threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 101, // +1%, below 2% threshold
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
  });

  it('marks bearish call as correct when price falls above threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bearish',
      priceAtVideo: 100,
      priceAtCheck: 97, // -3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
    expect(result.pctChange).toBeCloseTo(-3.0);
  });

  it('marks bearish call as incorrect when price rises', () => {
    const input: ScoringInput = {
      sentiment: 'bearish',
      priceAtVideo: 100,
      priceAtCheck: 105, // +5%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
  });

  it('handles edge case of exactly threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 102, // exactly 2%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
  });

  it('handles zero price at video (edge case)', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 0,
      priceAtCheck: 100,
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
    expect(result.pctChange).toBe(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/lib/scoring.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/lib/scoring.ts`:
```typescript
export interface ScoringInput {
  sentiment: 'bullish' | 'bearish';
  priceAtVideo: number;
  priceAtCheck: number;
  thresholdPct: number;
}

export interface ScoringResult {
  pctChange: number;
  correct: boolean;
}

export function calculateAccuracy(input: ScoringInput): ScoringResult {
  const { sentiment, priceAtVideo, priceAtCheck, thresholdPct } = input;

  // Handle edge case of zero price
  if (priceAtVideo === 0) {
    return {
      pctChange: 0,
      correct: false,
    };
  }

  const pctChange = ((priceAtCheck - priceAtVideo) / priceAtVideo) * 100;

  let correct = false;

  if (sentiment === 'bullish') {
    // Bullish is correct if price rose by at least threshold
    correct = pctChange >= thresholdPct;
  } else {
    // Bearish is correct if price fell by at least threshold
    correct = pctChange <= -thresholdPct;
  }

  return {
    pctChange,
    correct,
  };
}

export function addDays(dateStr: string, days: number): string {
  const date = new Date(dateStr);
  date.setDate(date.getDate() + days);
  return date.toISOString().split('T')[0];
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/lib/scoring.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/scoring.ts src/__tests__/lib/scoring.test.ts
git commit -m "feat: add accuracy scoring logic"
```

---

## Task 3: Create Score Accuracy Workflow

**Files:**
- Create: `src/workflows/scoreAccuracy.ts`
- Create: `src/__tests__/workflows/scoreAccuracy.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/scoreAccuracy.test.ts`:
```typescript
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
      workflowsPath: new URL('../../workflows/scoreAccuracy.js', import.meta.url).pathname,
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
      workflowsPath: new URL('../../workflows/scoreAccuracy.js', import.meta.url).pathname,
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
      workflowsPath: new URL('../../workflows/scoreAccuracy.js', import.meta.url).pathname,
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
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/scoreAccuracy.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/scoreAccuracy.ts`:
```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type { Mention, Price, Outcome } from '../lib/schema.js';
import { calculateAccuracy, addDays } from '../lib/scoring.js';

interface ScoringActivities {
  getUnscoredMentionsOlderThan(days: number): Promise<(Mention & { videoPublishedAt: string })[]>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  saveOutcome(outcome: Outcome): Promise<void>;
}

const activities = proxyActivities<ScoringActivities>({
  startToCloseTimeout: '30s',
  retry: {
    maximumAttempts: 3,
  },
});

export interface ScoreAccuracyInput {
  checkDays: number; // Days to wait before scoring (e.g., 14)
  thresholdPct: number; // Price move threshold (e.g., 2%)
}

export interface ScoreAccuracyResult {
  mentionsProcessed: number;
  mentionsScored: number;
  mentionsSkipped: number;
  correctCount: number;
  incorrectCount: number;
}

export async function scoreAccuracyWorkflow(
  input: ScoreAccuracyInput
): Promise<ScoreAccuracyResult> {
  const { checkDays, thresholdPct } = input;

  log.info('Starting accuracy scoring', { checkDays, thresholdPct });

  // Get all unscored mentions older than checkDays
  const mentions = await activities.getUnscoredMentionsOlderThan(checkDays);
  log.info('Found unscored mentions', { count: mentions.length });

  let mentionsScored = 0;
  let mentionsSkipped = 0;
  let correctCount = 0;
  let incorrectCount = 0;

  for (const mention of mentions) {
    const videoDate = mention.videoPublishedAt.split('T')[0];
    const checkDate = addDays(mention.videoPublishedAt, checkDays);

    // Get prices at video date and check date
    const priceAtVideo = await activities.getPrice(mention.ticker, videoDate);
    const priceAtCheck = await activities.getPrice(mention.ticker, checkDate);

    if (!priceAtVideo || !priceAtCheck) {
      log.warn('Missing price data, skipping', {
        mentionId: mention.id,
        ticker: mention.ticker,
        hasVideoPrice: Boolean(priceAtVideo),
        hasCheckPrice: Boolean(priceAtCheck),
      });
      mentionsSkipped++;
      continue;
    }

    // Calculate accuracy
    const result = calculateAccuracy({
      sentiment: mention.sentiment as 'bullish' | 'bearish',
      priceAtVideo: priceAtVideo.close,
      priceAtCheck: priceAtCheck.close,
      thresholdPct,
    });

    // Save outcome
    await activities.saveOutcome({
      mentionId: mention.id!,
      priceAtVideo: priceAtVideo.close,
      priceAtCheck: priceAtCheck.close,
      pctChange: result.pctChange,
      correct: result.correct,
      scoredAt: new Date().toISOString(),
    });

    mentionsScored++;
    if (result.correct) {
      correctCount++;
    } else {
      incorrectCount++;
    }

    log.info('Scored mention', {
      mentionId: mention.id,
      ticker: mention.ticker,
      sentiment: mention.sentiment,
      pctChange: result.pctChange.toFixed(2),
      correct: result.correct,
    });
  }

  log.info('Completed accuracy scoring', {
    mentionsProcessed: mentions.length,
    mentionsScored,
    mentionsSkipped,
    correctCount,
    incorrectCount,
  });

  return {
    mentionsProcessed: mentions.length,
    mentionsScored,
    mentionsSkipped,
    correctCount,
    incorrectCount,
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/scoreAccuracy.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/scoreAccuracy.ts src/__tests__/workflows/scoreAccuracy.test.ts
git commit -m "feat: add scoreAccuracy workflow"
```

---

## Task 4: Update Exports

**Files:**
- Modify: `src/workflows/index.ts`

**Step 1: Update workflow exports**

Update `src/workflows/index.ts`:
```typescript
export { scrapeChannelWorkflow, type ScrapeChannelInput, type ScrapeChannelResult } from './scrapeChannel.js';
export { scrapeChannelsWorkflow, type ScrapeChannelsInput, type ScrapeChannelsResult } from './scrapeChannels.js';
export { extractVideoWorkflow, type ExtractVideoInput, type ExtractVideoResult } from './extractVideo.js';
export { trackPricesWorkflow, type TrackPricesInput, type TrackPricesResult } from './trackPrices.js';
export { scoreAccuracyWorkflow, type ScoreAccuracyInput, type ScoreAccuracyResult } from './scoreAccuracy.js';
```

**Step 2: Commit**

```bash
git add src/workflows/index.ts
git commit -m "chore: export scoreAccuracy workflow"
```

---

## Phase 5 Complete

**Summary of what was built:**
- Database methods for retrieving unscored mentions
- Pure scoring logic with threshold-based accuracy calculation
- `scoreAccuracyWorkflow` - daily cron to score mentions from 14+ days ago
- Handles missing price data gracefully
- Comprehensive tests for scoring logic and workflow

**Next phase:** Phase 6 - Feature Building
