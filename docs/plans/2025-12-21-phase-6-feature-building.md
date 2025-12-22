# Phase 6: Feature Building

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement workflow that computes rolling window aggregate features per channel for ML model training.

**Architecture:** Daily cron workflow calculates accuracy, volume, confidence, and other metrics over 7d/30d/90d/180d windows for each channel.

**Tech Stack:** Temporal workflows, SQLite aggregations

**Prerequisites:** Phase 1-5 complete (database, scraping, extraction, prices, scoring)

---

## Task 1: Create Feature Calculation Module

**Files:**
- Create: `src/lib/features.ts`
- Create: `src/__tests__/lib/features.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/features.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import {
  calculateAccuracyForWindow,
  calculateMentionsPerVideo,
  calculateSentimentRatio,
  calculateConfidenceAccuracyCorrelation,
  calculateAccuracyStdDev,
  type MentionWithOutcome,
} from '../../lib/features.js';

describe('feature calculations', () => {
  describe('calculateAccuracyForWindow', () => {
    it('calculates accuracy from scored mentions', () => {
      const mentions: MentionWithOutcome[] = [
        { correct: true },
        { correct: true },
        { correct: false },
        { correct: true },
      ] as any;

      const accuracy = calculateAccuracyForWindow(mentions);

      expect(accuracy).toBeCloseTo(0.75); // 3/4 = 75%
    });

    it('returns null for empty array', () => {
      const accuracy = calculateAccuracyForWindow([]);
      expect(accuracy).toBeNull();
    });

    it('returns null when no scored mentions', () => {
      const mentions: MentionWithOutcome[] = [
        { correct: null },
        { correct: null },
      ] as any;

      const accuracy = calculateAccuracyForWindow(mentions);
      expect(accuracy).toBeNull();
    });
  });

  describe('calculateMentionsPerVideo', () => {
    it('calculates average mentions per video', () => {
      const videoMentionCounts = [3, 5, 2, 4]; // 4 videos, 14 mentions total

      const avg = calculateMentionsPerVideo(14, 4);

      expect(avg).toBeCloseTo(3.5);
    });

    it('returns null when no videos', () => {
      const avg = calculateMentionsPerVideo(0, 0);
      expect(avg).toBeNull();
    });
  });

  describe('calculateSentimentRatio', () => {
    it('calculates ratio of bullish to total mentions', () => {
      const mentions = [
        { sentiment: 'bullish' },
        { sentiment: 'bullish' },
        { sentiment: 'bearish' },
        { sentiment: 'bullish' },
      ] as any;

      const ratio = calculateSentimentRatio(mentions);

      expect(ratio).toBeCloseTo(0.75); // 3/4 bullish
    });

    it('returns null for empty array', () => {
      const ratio = calculateSentimentRatio([]);
      expect(ratio).toBeNull();
    });
  });

  describe('calculateConfidenceAccuracyCorrelation', () => {
    it('calculates positive correlation', () => {
      // High confidence -> correct, low confidence -> incorrect
      const mentions: MentionWithOutcome[] = [
        { confidence: 0.9, correct: true },
        { confidence: 0.8, correct: true },
        { confidence: 0.3, correct: false },
        { confidence: 0.2, correct: false },
      ] as any;

      const corr = calculateConfidenceAccuracyCorrelation(mentions);

      expect(corr).toBeGreaterThan(0.5); // Strong positive correlation
    });

    it('returns null with insufficient data', () => {
      const mentions: MentionWithOutcome[] = [
        { confidence: 0.9, correct: true },
      ] as any;

      const corr = calculateConfidenceAccuracyCorrelation(mentions);
      expect(corr).toBeNull();
    });
  });

  describe('calculateAccuracyStdDev', () => {
    it('calculates standard deviation of rolling accuracy', () => {
      // Daily accuracies: 0.5, 0.6, 0.7, 0.8, 0.9 (mean = 0.7)
      const dailyAccuracies = [0.5, 0.6, 0.7, 0.8, 0.9];

      const stddev = calculateAccuracyStdDev(dailyAccuracies);

      // Variance = ((0.2)^2 + (0.1)^2 + 0 + (0.1)^2 + (0.2)^2) / 5 = 0.02
      // StdDev = sqrt(0.02) ≈ 0.141
      expect(stddev).toBeCloseTo(0.141, 2);
    });

    it('returns null with insufficient data', () => {
      const stddev = calculateAccuracyStdDev([0.5]);
      expect(stddev).toBeNull();
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/lib/features.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/lib/features.ts`:
```typescript
import type { Mention, Outcome } from './schema.js';

export interface MentionWithOutcome extends Mention {
  correct: boolean | null;
  confidence: number;
  sentiment: 'bullish' | 'bearish';
}

export function calculateAccuracyForWindow(
  mentions: MentionWithOutcome[]
): number | null {
  const scored = mentions.filter((m) => m.correct !== null);
  if (scored.length === 0) return null;

  const correct = scored.filter((m) => m.correct === true).length;
  return correct / scored.length;
}

export function calculateMentionsPerVideo(
  totalMentions: number,
  totalVideos: number
): number | null {
  if (totalVideos === 0) return null;
  return totalMentions / totalVideos;
}

export function calculateSentimentRatio(
  mentions: { sentiment: string }[]
): number | null {
  if (mentions.length === 0) return null;

  const bullish = mentions.filter((m) => m.sentiment === 'bullish').length;
  return bullish / mentions.length;
}

export function calculateConfidenceAccuracyCorrelation(
  mentions: MentionWithOutcome[]
): number | null {
  const scored = mentions.filter((m) => m.correct !== null);
  if (scored.length < 3) return null; // Need at least 3 data points

  const confidences = scored.map((m) => m.confidence);
  const outcomes = scored.map((m) => (m.correct ? 1 : 0));

  return pearsonCorrelation(confidences, outcomes);
}

export function calculateAccuracyStdDev(
  dailyAccuracies: number[]
): number | null {
  if (dailyAccuracies.length < 2) return null;

  const mean = dailyAccuracies.reduce((a, b) => a + b, 0) / dailyAccuracies.length;
  const squaredDiffs = dailyAccuracies.map((x) => Math.pow(x - mean, 2));
  const variance = squaredDiffs.reduce((a, b) => a + b, 0) / dailyAccuracies.length;

  return Math.sqrt(variance);
}

function pearsonCorrelation(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 2) return null;

  const n = x.length;
  const sumX = x.reduce((a, b) => a + b, 0);
  const sumY = y.reduce((a, b) => a + b, 0);
  const sumXY = x.reduce((acc, xi, i) => acc + xi * y[i], 0);
  const sumX2 = x.reduce((acc, xi) => acc + xi * xi, 0);
  const sumY2 = y.reduce((acc, yi) => acc + yi * yi, 0);

  const numerator = n * sumXY - sumX * sumY;
  const denominator = Math.sqrt(
    (n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY)
  );

  if (denominator === 0) return null;

  return numerator / denominator;
}

export function countUniqueValues<T>(arr: T[], key: keyof T): number {
  const unique = new Set(arr.map((item) => item[key]));
  return unique.size;
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/lib/features.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/features.ts src/__tests__/lib/features.test.ts
git commit -m "feat: add feature calculation functions"
```

---

## Task 2: Add Database Methods for Feature Building

**Files:**
- Modify: `src/activities/db.ts`
- Update: `src/__tests__/activities/db.test.ts`

**Step 1: Add tests for feature-related queries**

Add to `src/__tests__/activities/db.test.ts`:
```typescript
describe('features', () => {
  beforeEach(async () => {
    await activities.upsertChannel({
      id: 'UC123',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    });

    // Create videos over several days
    for (let i = 0; i < 10; i++) {
      const date = new Date();
      date.setDate(date.getDate() - i);

      await activities.saveVideo({
        id: `vid${i}`,
        channelId: 'UC123',
        title: `Video ${i}`,
        publishedAt: date.toISOString(),
        transcript: 'transcript',
        processedAt: date.toISOString(),
      });

      await activities.saveMentions([
        {
          videoId: `vid${i}`,
          ticker: 'AAPL',
          sentiment: i % 2 === 0 ? 'bullish' : 'bearish',
          confidence: 0.5 + i * 0.05,
          reasoning: null,
          extractedAt: date.toISOString(),
        },
      ]);
    }
  });

  it('gets mentions with outcomes for a channel in date range', async () => {
    const endDate = new Date().toISOString();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);

    const mentions = await activities.getMentionsWithOutcomesForChannel(
      'UC123',
      startDate.toISOString(),
      endDate
    );

    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions.length).toBeLessThanOrEqual(8); // 7 days
  });

  it('gets video count for channel in date range', async () => {
    const endDate = new Date().toISOString();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);

    const count = await activities.getVideoCountForChannel(
      'UC123',
      startDate.toISOString(),
      endDate
    );

    expect(count).toBeGreaterThan(0);
  });

  it('saves and retrieves channel features', async () => {
    const features = {
      channelId: 'UC123',
      date: '2024-12-15',
      accuracy7d: 0.75,
      accuracy30d: 0.70,
      accuracy90d: null,
      accuracy180d: null,
      videos7d: 5,
      videos30d: 20,
      mentionsPerVideo7d: 2.5,
      mentionsPerVideo30d: 3.0,
      avgConfidence7d: 0.8,
      confidenceAccuracyCorr30d: 0.5,
      accuracyStddev30d: 0.1,
      sentimentRatio7d: 0.6,
      uniqueTickers7d: 10,
      uniqueTickers30d: 25,
    };

    await activities.saveChannelFeatures(features);

    const retrieved = await activities.getChannelFeatures('UC123', '2024-12-15');
    expect(retrieved).not.toBeNull();
    expect(retrieved?.accuracy7d).toBe(0.75);
    expect(retrieved?.videos7d).toBe(5);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: FAIL

**Step 3: Add implementation to db.ts**

Add to `DbActivities` interface:
```typescript
getMentionsWithOutcomesForChannel(
  channelId: string,
  startDate: string,
  endDate: string
): Promise<MentionWithOutcome[]>;
getVideoCountForChannel(channelId: string, startDate: string, endDate: string): Promise<number>;
saveChannelFeatures(features: ChannelFeatures): Promise<void>;
getChannelFeatures(channelId: string, date: string): Promise<ChannelFeatures | null>;
```

Add statements:
```typescript
getMentionsWithOutcomesForChannel: db.prepare(`
  SELECT m.*, o.correct
  FROM mentions m
  JOIN videos v ON m.video_id = v.id
  LEFT JOIN outcomes o ON m.id = o.mention_id
  WHERE v.channel_id = ?
    AND v.published_at >= ?
    AND v.published_at <= ?
`),
getVideoCountForChannel: db.prepare(`
  SELECT COUNT(*) as count FROM videos
  WHERE channel_id = ?
    AND published_at >= ?
    AND published_at <= ?
`),
saveChannelFeatures: db.prepare(`
  INSERT INTO channel_features (
    channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d,
    videos_7d, videos_30d, mentions_per_video_7d, mentions_per_video_30d,
    avg_confidence_7d, confidence_accuracy_corr_30d, accuracy_stddev_30d,
    sentiment_ratio_7d, unique_tickers_7d, unique_tickers_30d
  ) VALUES (
    @channelId, @date, @accuracy7d, @accuracy30d, @accuracy90d, @accuracy180d,
    @videos7d, @videos30d, @mentionsPerVideo7d, @mentionsPerVideo30d,
    @avgConfidence7d, @confidenceAccuracyCorr30d, @accuracyStddev30d,
    @sentimentRatio7d, @uniqueTickers7d, @uniqueTickers30d
  )
  ON CONFLICT(channel_id, date) DO UPDATE SET
    accuracy_7d = @accuracy7d, accuracy_30d = @accuracy30d,
    accuracy_90d = @accuracy90d, accuracy_180d = @accuracy180d,
    videos_7d = @videos7d, videos_30d = @videos30d,
    mentions_per_video_7d = @mentionsPerVideo7d, mentions_per_video_30d = @mentionsPerVideo30d,
    avg_confidence_7d = @avgConfidence7d, confidence_accuracy_corr_30d = @confidenceAccuracyCorr30d,
    accuracy_stddev_30d = @accuracyStddev30d, sentiment_ratio_7d = @sentimentRatio7d,
    unique_tickers_7d = @uniqueTickers7d, unique_tickers_30d = @uniqueTickers30d
`),
getChannelFeatures: db.prepare(`
  SELECT * FROM channel_features WHERE channel_id = ? AND date = ?
`),
```

Add implementations:
```typescript
async getMentionsWithOutcomesForChannel(channelId, startDate, endDate) {
  const rows = stmts.getMentionsWithOutcomesForChannel.all(channelId, startDate, endDate) as any[];
  return rows.map((row) => ({
    ...mapMention(row),
    correct: row.correct === null ? null : Boolean(row.correct),
  }));
},
async getVideoCountForChannel(channelId, startDate, endDate) {
  const row = stmts.getVideoCountForChannel.get(channelId, startDate, endDate) as { count: number };
  return row.count;
},
async saveChannelFeatures(features) {
  stmts.saveChannelFeatures.run(features);
},
async getChannelFeatures(channelId, date) {
  const row = stmts.getChannelFeatures.get(channelId, date) as any;
  if (!row) return null;
  return {
    channelId: row.channel_id,
    date: row.date,
    accuracy7d: row.accuracy_7d,
    accuracy30d: row.accuracy_30d,
    accuracy90d: row.accuracy_90d,
    accuracy180d: row.accuracy_180d,
    videos7d: row.videos_7d,
    videos30d: row.videos_30d,
    mentionsPerVideo7d: row.mentions_per_video_7d,
    mentionsPerVideo30d: row.mentions_per_video_30d,
    avgConfidence7d: row.avg_confidence_7d,
    confidenceAccuracyCorr30d: row.confidence_accuracy_corr_30d,
    accuracyStddev30d: row.accuracy_stddev_30d,
    sentimentRatio7d: row.sentiment_ratio_7d,
    uniqueTickers7d: row.unique_tickers_7d,
    uniqueTickers30d: row.unique_tickers_30d,
  };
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
git commit -m "feat: add database methods for feature building"
```

---

## Task 3: Create Build Features Workflow

**Files:**
- Create: `src/workflows/buildFeatures.ts`
- Create: `src/__tests__/workflows/buildFeatures.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/buildFeatures.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { buildFeaturesWorkflow } from '../../workflows/buildFeatures.js';

describe('buildFeaturesWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('builds features for all channels', async () => {
    const savedFeatures: any[] = [];

    const activities = {
      getAllChannels: async () => [
        { id: 'UC1', name: 'Channel 1', addedAt: '2024-01-01' },
        { id: 'UC2', name: 'Channel 2', addedAt: '2024-01-01' },
      ],
      getMentionsWithOutcomesForChannel: async () => [
        { id: 1, ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, correct: true },
        { id: 2, ticker: 'NVDA', sentiment: 'bearish', confidence: 0.6, correct: false },
      ],
      getVideoCountForChannel: async () => 5,
      saveChannelFeatures: async (features: any) => {
        savedFeatures.push(features);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/buildFeatures.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(buildFeaturesWorkflow, {
        args: [{ date: '2024-12-15' }],
        taskQueue: 'test',
        workflowId: 'test-build-features-1',
      })
    );

    expect(result.channelsProcessed).toBe(2);
    expect(savedFeatures).toHaveLength(2);
    expect(savedFeatures[0].channelId).toBe('UC1');
    expect(savedFeatures[0].accuracy7d).toBe(0.5); // 1/2 correct
  });

  it('handles channels with no data', async () => {
    const savedFeatures: any[] = [];

    const activities = {
      getAllChannels: async () => [
        { id: 'UC1', name: 'Empty Channel', addedAt: '2024-01-01' },
      ],
      getMentionsWithOutcomesForChannel: async () => [],
      getVideoCountForChannel: async () => 0,
      saveChannelFeatures: async (features: any) => {
        savedFeatures.push(features);
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/buildFeatures.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(buildFeaturesWorkflow, {
        args: [{ date: '2024-12-15' }],
        taskQueue: 'test',
        workflowId: 'test-build-features-2',
      })
    );

    expect(result.channelsProcessed).toBe(1);
    expect(savedFeatures[0].accuracy7d).toBeNull();
    expect(savedFeatures[0].videos7d).toBe(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/buildFeatures.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/buildFeatures.ts`:
```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type { Channel, ChannelFeatures } from '../lib/schema.js';
import type { MentionWithOutcome } from '../lib/features.js';
import {
  calculateAccuracyForWindow,
  calculateMentionsPerVideo,
  calculateSentimentRatio,
  calculateConfidenceAccuracyCorrelation,
  countUniqueValues,
} from '../lib/features.js';

interface FeatureActivities {
  getAllChannels(): Promise<Channel[]>;
  getMentionsWithOutcomesForChannel(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<MentionWithOutcome[]>;
  getVideoCountForChannel(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<number>;
  saveChannelFeatures(features: ChannelFeatures): Promise<void>;
}

const activities = proxyActivities<FeatureActivities>({
  startToCloseTimeout: '1m',
  retry: {
    maximumAttempts: 3,
  },
});

export interface BuildFeaturesInput {
  date: string; // YYYY-MM-DD
}

export interface BuildFeaturesResult {
  date: string;
  channelsProcessed: number;
}

function subtractDays(dateStr: string, days: number): string {
  const date = new Date(dateStr);
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

export async function buildFeaturesWorkflow(
  input: BuildFeaturesInput
): Promise<BuildFeaturesResult> {
  const { date } = input;
  const endDate = new Date(date).toISOString();

  log.info('Starting feature building', { date });

  const channels = await activities.getAllChannels();
  log.info('Found channels', { count: channels.length });

  const windows = [7, 30, 90, 180];

  for (const channel of channels) {
    log.info('Processing channel', { channelId: channel.id });

    // Get data for each window
    const mentionsByWindow: Record<number, MentionWithOutcome[]> = {};
    const videoCountByWindow: Record<number, number> = {};

    for (const days of windows) {
      const startDate = subtractDays(date, days);
      mentionsByWindow[days] = await activities.getMentionsWithOutcomesForChannel(
        channel.id,
        startDate,
        endDate
      );
      videoCountByWindow[days] = await activities.getVideoCountForChannel(
        channel.id,
        startDate,
        endDate
      );
    }

    // Calculate features
    const features: ChannelFeatures = {
      channelId: channel.id,
      date,

      // Accuracy metrics
      accuracy7d: calculateAccuracyForWindow(mentionsByWindow[7]),
      accuracy30d: calculateAccuracyForWindow(mentionsByWindow[30]),
      accuracy90d: calculateAccuracyForWindow(mentionsByWindow[90]),
      accuracy180d: calculateAccuracyForWindow(mentionsByWindow[180]),

      // Volume metrics
      videos7d: videoCountByWindow[7],
      videos30d: videoCountByWindow[30],
      mentionsPerVideo7d: calculateMentionsPerVideo(
        mentionsByWindow[7].length,
        videoCountByWindow[7]
      ),
      mentionsPerVideo30d: calculateMentionsPerVideo(
        mentionsByWindow[30].length,
        videoCountByWindow[30]
      ),

      // Confidence metrics
      avgConfidence7d: mentionsByWindow[7].length > 0
        ? mentionsByWindow[7].reduce((sum, m) => sum + m.confidence, 0) / mentionsByWindow[7].length
        : null,
      confidenceAccuracyCorr30d: calculateConfidenceAccuracyCorrelation(mentionsByWindow[30]),

      // Stability metrics
      accuracyStddev30d: null, // Would need daily accuracy data

      // Sentiment metrics
      sentimentRatio7d: calculateSentimentRatio(mentionsByWindow[7]),

      // Diversity metrics
      uniqueTickers7d: countUniqueValues(mentionsByWindow[7], 'ticker' as any),
      uniqueTickers30d: countUniqueValues(mentionsByWindow[30], 'ticker' as any),
    };

    await activities.saveChannelFeatures(features);

    log.info('Saved features for channel', {
      channelId: channel.id,
      accuracy7d: features.accuracy7d,
      videos7d: features.videos7d,
    });
  }

  log.info('Completed feature building', {
    date,
    channelsProcessed: channels.length,
  });

  return {
    date,
    channelsProcessed: channels.length,
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/buildFeatures.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/buildFeatures.ts src/__tests__/workflows/buildFeatures.test.ts
git commit -m "feat: add buildFeatures workflow for ML feature generation"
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
export { buildFeaturesWorkflow, type BuildFeaturesInput, type BuildFeaturesResult } from './buildFeatures.js';
```

**Step 2: Commit**

```bash
git add src/workflows/index.ts
git commit -m "chore: export buildFeatures workflow"
```

---

## Phase 6 Complete

**Summary of what was built:**
- Feature calculation functions (accuracy, mentions/video, sentiment ratio, correlation)
- Database methods for aggregating mentions across date ranges
- `buildFeaturesWorkflow` - daily cron to compute all rolling window features
- Stores features in `channel_features` table for ML consumption
- Comprehensive tests for all calculations and workflow

**Next phase:** Phase 7 - Backfill (historical data loading)
