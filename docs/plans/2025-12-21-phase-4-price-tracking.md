# Phase 4: Price Tracking

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement Tiingo API activities and workflow for fetching daily stock prices.

**Architecture:** Create activity that calls Tiingo REST API for daily end-of-day prices, store in database. Daily cron workflow fetches prices for all tickers with recent mentions.

**Tech Stack:** Tiingo API, Temporal workflows

**Prerequisites:** Phase 1-3 complete (database, scraping, extraction)

---

## Task 1: Create Tiingo Activity

**Files:**
- Create: `src/activities/tiingo.ts`
- Create: `src/__tests__/activities/tiingo.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/tiingo.test.ts`:
```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchDailyPrices, fetchPriceRange } from '../../activities/tiingo.js';

const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('tiingo activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('fetchDailyPrices', () => {
    it('fetches and parses daily prices for multiple tickers', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          close: 150.25,
          adjClose: 150.25,
        },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchDailyPrices(['AAPL', 'NVDA'], '2024-12-15', 'test-api-key');

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(2);
      expect(prices[0].ticker).toBe('AAPL');
      expect(prices[0].close).toBe(150.25);
    });

    it('handles API errors gracefully', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [{ date: '2024-12-15T00:00:00+00:00', close: 100 }],
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          statusText: 'Not Found',
        });

      const prices = await fetchDailyPrices(['AAPL', 'INVALID'], '2024-12-15', 'test-api-key');

      // Should return price for AAPL, skip INVALID
      expect(prices).toHaveLength(1);
      expect(prices[0].ticker).toBe('AAPL');
    });

    it('handles empty response', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => [],
      });

      const prices = await fetchDailyPrices(['AAPL'], '2024-12-15', 'test-api-key');

      expect(prices).toHaveLength(0);
    });
  });

  describe('fetchPriceRange', () => {
    it('fetches prices for a date range', async () => {
      const tiingoResponse = [
        { date: '2024-12-01T00:00:00+00:00', close: 145.00 },
        { date: '2024-12-02T00:00:00+00:00', close: 146.50 },
        { date: '2024-12-03T00:00:00+00:00', close: 148.00 },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchPriceRange('AAPL', '2024-12-01', '2024-12-03', 'test-api-key');

      expect(prices).toHaveLength(3);
      expect(prices[0].date).toBe('2024-12-01');
      expect(prices[2].close).toBe(148.00);
    });

    it('returns empty array on API error', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
      });

      const prices = await fetchPriceRange('AAPL', '2024-12-01', '2024-12-03', 'test-api-key');

      expect(prices).toHaveLength(0);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/tiingo.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/activities/tiingo.ts`:
```typescript
import type { Price } from '../lib/schema.js';

const TIINGO_BASE_URL = 'https://api.tiingo.com';

interface TiingoPriceResponse {
  date: string;
  close: number;
  adjClose?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

function formatDate(isoDate: string): string {
  // Convert "2024-12-15T00:00:00+00:00" to "2024-12-15"
  return isoDate.split('T')[0];
}

export async function fetchDailyPrices(
  tickers: string[],
  date: string,
  apiKey: string
): Promise<Price[]> {
  const prices: Price[] = [];

  for (const ticker of tickers) {
    try {
      const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${date}&endDate=${date}&token=${apiKey}`;

      const response = await fetch(url);

      if (!response.ok) {
        console.warn(`Tiingo API error for ${ticker}: ${response.status}`);
        continue;
      }

      const data = (await response.json()) as TiingoPriceResponse[];

      if (data.length > 0) {
        prices.push({
          ticker: ticker.toUpperCase(),
          date: formatDate(data[0].date),
          close: data[0].adjClose ?? data[0].close,
        });
      }
    } catch (error) {
      console.error(`Failed to fetch price for ${ticker}:`, error);
      continue;
    }
  }

  return prices;
}

export async function fetchPriceRange(
  ticker: string,
  startDate: string,
  endDate: string,
  apiKey: string
): Promise<Price[]> {
  try {
    const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${startDate}&endDate=${endDate}&token=${apiKey}`;

    const response = await fetch(url);

    if (!response.ok) {
      console.warn(`Tiingo API error for ${ticker}: ${response.status}`);
      return [];
    }

    const data = (await response.json()) as TiingoPriceResponse[];

    return data.map((d) => ({
      ticker: ticker.toUpperCase(),
      date: formatDate(d.date),
      close: d.adjClose ?? d.close,
    }));
  } catch (error) {
    console.error(`Failed to fetch price range for ${ticker}:`, error);
    return [];
  }
}

export async function getActiveTickers(
  db: {
    getRecentMentionTickers(days: number): Promise<string[]>;
  },
  days: number
): Promise<string[]> {
  return db.getRecentMentionTickers(days);
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/activities/tiingo.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/tiingo.ts src/__tests__/activities/tiingo.test.ts
git commit -m "feat: add Tiingo activities for fetching stock prices"
```

---

## Task 2: Add Database Method for Recent Tickers

**Files:**
- Modify: `src/activities/db.ts`
- Update: `src/__tests__/activities/db.test.ts`

**Step 1: Add test for getRecentMentionTickers**

Add to `src/__tests__/activities/db.test.ts`:
```typescript
describe('tickers', () => {
  beforeEach(async () => {
    await activities.upsertChannel({
      id: 'UC123',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    });
    await activities.saveVideo({
      id: 'vid123',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: new Date().toISOString(),
      transcript: 'Some transcript',
      processedAt: new Date().toISOString(),
    });
  });

  it('gets unique tickers from recent mentions', async () => {
    const now = new Date();
    await activities.saveMentions([
      {
        videoId: 'vid123',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        reasoning: null,
        extractedAt: now.toISOString(),
      },
      {
        videoId: 'vid123',
        ticker: 'NVDA',
        sentiment: 'bearish',
        confidence: 0.6,
        reasoning: null,
        extractedAt: now.toISOString(),
      },
      {
        videoId: 'vid123',
        ticker: 'AAPL', // duplicate
        sentiment: 'bullish',
        confidence: 0.9,
        reasoning: null,
        extractedAt: now.toISOString(),
      },
    ]);

    const tickers = await activities.getRecentMentionTickers(30);

    expect(tickers).toHaveLength(2);
    expect(tickers).toContain('AAPL');
    expect(tickers).toContain('NVDA');
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: FAIL - getRecentMentionTickers is not a function

**Step 3: Add implementation to db.ts**

Add to `DbActivities` interface in `src/activities/db.ts`:
```typescript
// Add to interface
getRecentMentionTickers(days: number): Promise<string[]>;
```

Add statement:
```typescript
getRecentMentionTickers: db.prepare(`
  SELECT DISTINCT ticker FROM mentions
  WHERE extracted_at >= datetime('now', '-' || ? || ' days')
`),
```

Add implementation:
```typescript
async getRecentMentionTickers(days: number) {
  const rows = stmts.getRecentMentionTickers.all(days) as { ticker: string }[];
  return rows.map((r) => r.ticker);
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
git commit -m "feat: add getRecentMentionTickers to db activities"
```

---

## Task 3: Create Track Prices Workflow

**Files:**
- Create: `src/workflows/trackPrices.ts`
- Create: `src/__tests__/workflows/trackPrices.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/trackPrices.test.ts`:
```typescript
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
      workflowsPath: new URL('../../workflows/trackPrices.js', import.meta.url).pathname,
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
      workflowsPath: new URL('../../workflows/trackPrices.js', import.meta.url).pathname,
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
      workflowsPath: new URL('../../workflows/trackPrices.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(trackPricesWorkflow, {
        args: [{
          date: '2024-12-15',
          tiingoApiKey: 'test-key',
          lookbackDays: 30,
          batchSize: 10,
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
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/trackPrices.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/trackPrices.ts`:
```typescript
import { proxyActivities, sleep, log } from '@temporalio/workflow';
import type { Price } from '../lib/schema.js';

interface PriceActivities {
  getRecentMentionTickers(days: number): Promise<string[]>;
  fetchDailyPrices(tickers: string[], date: string, apiKey: string): Promise<Price[]>;
  savePrices(prices: Price[]): Promise<void>;
}

const activities = proxyActivities<PriceActivities>({
  startToCloseTimeout: '30s',
  retry: {
    maximumAttempts: 5,
    initialInterval: '1m',
    maximumInterval: '10m',
  },
});

export interface TrackPricesInput {
  date: string; // YYYY-MM-DD
  tiingoApiKey: string;
  lookbackDays: number;
  batchSize?: number;
  batchDelayMs?: number;
}

export interface TrackPricesResult {
  date: string;
  tickersProcessed: number;
  pricesSaved: number;
}

export async function trackPricesWorkflow(
  input: TrackPricesInput
): Promise<TrackPricesResult> {
  const {
    date,
    tiingoApiKey,
    lookbackDays,
    batchSize = 10,
    batchDelayMs = 5000,
  } = input;

  log.info('Starting price tracking', { date, lookbackDays });

  // Get all tickers with recent mentions
  const tickers = await activities.getRecentMentionTickers(lookbackDays);
  log.info('Found active tickers', { count: tickers.length });

  if (tickers.length === 0) {
    return {
      date,
      tickersProcessed: 0,
      pricesSaved: 0,
    };
  }

  // Process in batches to respect rate limits
  const allPrices: Price[] = [];

  for (let i = 0; i < tickers.length; i += batchSize) {
    const batch = tickers.slice(i, i + batchSize);
    log.info('Processing batch', { batchIndex: Math.floor(i / batchSize), batchSize: batch.length });

    const prices = await activities.fetchDailyPrices(batch, date, tiingoApiKey);
    allPrices.push(...prices);

    // Delay between batches (except for last batch)
    if (i + batchSize < tickers.length && batchDelayMs > 0) {
      await sleep(batchDelayMs);
    }
  }

  // Save all prices
  if (allPrices.length > 0) {
    await activities.savePrices(allPrices);
  }

  log.info('Completed price tracking', {
    date,
    tickersProcessed: tickers.length,
    pricesSaved: allPrices.length,
  });

  return {
    date,
    tickersProcessed: tickers.length,
    pricesSaved: allPrices.length,
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/trackPrices.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/trackPrices.ts src/__tests__/workflows/trackPrices.test.ts
git commit -m "feat: add trackPrices workflow for daily price updates"
```

---

## Task 4: Update Activity and Workflow Exports

**Files:**
- Modify: `src/activities/index.ts`
- Modify: `src/workflows/index.ts`

**Step 1: Update activity exports**

Update `src/activities/index.ts`:
```typescript
export { listChannelVideos, getVideoTranscript, loadChannelConfig } from './youtube.js';
export { createDbActivities, type DbActivities } from './db.js';
export { extractMentionsFromTranscript } from './ollama.js';
export { fetchDailyPrices, fetchPriceRange } from './tiingo.js';
```

**Step 2: Update workflow exports**

Update `src/workflows/index.ts`:
```typescript
export { scrapeChannelWorkflow, type ScrapeChannelInput, type ScrapeChannelResult } from './scrapeChannel.js';
export { scrapeChannelsWorkflow, type ScrapeChannelsInput, type ScrapeChannelsResult } from './scrapeChannels.js';
export { extractVideoWorkflow, type ExtractVideoInput, type ExtractVideoResult } from './extractVideo.js';
export { trackPricesWorkflow, type TrackPricesInput, type TrackPricesResult } from './trackPrices.js';
```

**Step 3: Commit**

```bash
git add src/activities/index.ts src/workflows/index.ts
git commit -m "chore: export Tiingo activities and trackPrices workflow"
```

---

## Phase 4 Complete

**Summary of what was built:**
- Tiingo activities for fetching daily prices and price ranges
- Rate limit handling with batched requests
- Database method for getting recently mentioned tickers
- `trackPricesWorkflow` - daily cron to fetch prices for all active tickers
- Comprehensive tests for all new functionality

**Next phase:** Phase 5 - Accuracy Scoring
