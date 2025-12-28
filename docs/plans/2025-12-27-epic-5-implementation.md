# Epic 5: Feature Engineering Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build ML-ready feature vectors for each prediction with no look-ahead bias.

**Architecture:** Feature lookups use day-before snapshots from E4 aggregations. New `dailyFeatureBuildWorkflow` runs as Phase 4 in daily pipeline. Population priors handle cold-start for both channels and tickers.

**Tech Stack:** TypeScript, SQLite, Temporal workflows, Vitest

---

## Phase 1: Schema & Core Utilities

### Task 1: Add prediction_features table schema

**Files:**
- Modify: `src/lib/db.ts`
- Test: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/db.test.ts`:

```typescript
describe('prediction_features table', () => {
  it('should have prediction_features table with all columns', () => {
    const columns = db.prepare(`PRAGMA table_info(prediction_features)`).all() as { name: string }[];
    const columnNames = columns.map(c => c.name);

    // Core identifiers
    expect(columnNames).toContain('mention_id');
    expect(columnNames).toContain('ticker');
    expect(columnNames).toContain('channel_id');
    expect(columnNames).toContain('mention_date');

    // Targets
    expect(columnNames).toContain('hit_7d');
    expect(columnNames).toContain('hit_30d');
    expect(columnNames).toContain('hit_90d');
    expect(columnNames).toContain('hit_180d');

    // Channel features
    expect(columnNames).toContain('channel_accuracy_7d');
    expect(columnNames).toContain('channel_accuracy_30d');
    expect(columnNames).toContain('channel_accuracy_trend');
    expect(columnNames).toContain('channel_is_new');

    // Ticker features
    expect(columnNames).toContain('ticker_bullish_ratio_30d');
    expect(columnNames).toContain('ticker_is_new');

    // Cross features
    expect(columnNames).toContain('channel_ticker_hit_rate_7d');
    expect(columnNames).toContain('channel_ticker_hit_rate_30d');
    expect(columnNames).toContain('channel_ticker_count');

    // Market context
    expect(columnNames).toContain('spy_return_7d');
    expect(columnNames).toContain('spy_realized_vol_20d');

    // Metadata
    expect(columnNames).toContain('features_built_at');
  });

  it('should have indexes on prediction_features', () => {
    const indexes = db.prepare(`PRAGMA index_list(prediction_features)`).all() as { name: string }[];
    const indexNames = indexes.map(i => i.name);

    expect(indexNames).toContain('idx_pred_features_date');
    expect(indexNames).toContain('idx_pred_features_ticker');
    expect(indexNames).toContain('idx_pred_features_channel');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/db.test.ts -t "prediction_features"`
Expected: FAIL - table does not exist

**Step 3: Write minimal implementation**

Add to SCHEMA in `src/lib/db.ts` (after ticker_aggregations):

```typescript
  -- Prediction features for ML training
  CREATE TABLE IF NOT EXISTS prediction_features (
    mention_id INTEGER PRIMARY KEY,
    ticker TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    mention_date TEXT NOT NULL,

    -- Targets
    hit_7d INTEGER,
    hit_30d INTEGER,
    hit_90d INTEGER,
    hit_180d INTEGER,

    -- Channel features
    channel_accuracy_7d REAL,
    channel_accuracy_30d REAL,
    channel_accuracy_90d REAL,
    channel_accuracy_trend REAL,
    channel_velocity_trend REAL,
    channel_avg_confidence_30d REAL,
    channel_videos_30d INTEGER,
    channel_unique_tickers_30d INTEGER,

    -- Ticker features
    ticker_bullish_ratio_30d REAL,
    ticker_mention_velocity_7d REAL,
    ticker_weighted_confidence_30d REAL,
    ticker_hit_rate_30d REAL,
    ticker_unique_channels_30d INTEGER,

    -- Mention features
    mention_confidence REAL NOT NULL,
    mention_sentiment TEXT NOT NULL,

    -- Cross features
    channel_ticker_hit_rate_7d REAL,
    channel_ticker_hit_rate_30d REAL,
    channel_ticker_hit_rate_90d REAL,
    channel_ticker_hit_rate_180d REAL,
    channel_ticker_count INTEGER,

    -- Temporal features
    day_of_week INTEGER,
    is_monday INTEGER,
    is_friday INTEGER,
    day_of_month INTEGER,
    is_month_end INTEGER,
    is_month_start INTEGER,

    -- Market context
    spy_return_7d REAL,
    spy_realized_vol_20d REAL,

    -- Cold-start indicators
    channel_is_new INTEGER DEFAULT 0,
    ticker_is_new INTEGER DEFAULT 0,
    channel_sample_size INTEGER DEFAULT 0,

    -- Metadata
    features_built_at TEXT NOT NULL,

    FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_pred_features_date ON prediction_features(mention_date);
  CREATE INDEX IF NOT EXISTS idx_pred_features_ticker ON prediction_features(ticker);
  CREATE INDEX IF NOT EXISTS idx_pred_features_channel ON prediction_features(channel_id);
  CREATE INDEX IF NOT EXISTS idx_pred_features_hit30d ON prediction_features(hit_30d);
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/db.test.ts -t "prediction_features"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e5.1): add prediction_features table schema"
```

---

### Task 2: Add getTemporalFeatures utility

**Files:**
- Create: `src/lib/features.ts`
- Test: `src/__tests__/lib/features.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/features.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { getTemporalFeatures } from '../../lib/features.js';

describe('getTemporalFeatures', () => {
  it('should calculate day of week correctly (Sunday = 0)', () => {
    // 2024-06-16 is a Sunday
    const features = getTemporalFeatures('2024-06-16');
    expect(features.dayOfWeek).toBe(0);
  });

  it('should detect Monday', () => {
    // 2024-06-17 is a Monday
    const features = getTemporalFeatures('2024-06-17');
    expect(features.dayOfWeek).toBe(1);
    expect(features.isMonday).toBe(true);
    expect(features.isFriday).toBe(false);
  });

  it('should detect Friday', () => {
    // 2024-06-14 is a Friday
    const features = getTemporalFeatures('2024-06-14');
    expect(features.dayOfWeek).toBe(5);
    expect(features.isMonday).toBe(false);
    expect(features.isFriday).toBe(true);
  });

  it('should calculate day of month', () => {
    const features = getTemporalFeatures('2024-06-15');
    expect(features.dayOfMonth).toBe(15);
  });

  it('should detect month start (first 3 days)', () => {
    expect(getTemporalFeatures('2024-06-01').isMonthStart).toBe(true);
    expect(getTemporalFeatures('2024-06-03').isMonthStart).toBe(true);
    expect(getTemporalFeatures('2024-06-04').isMonthStart).toBe(false);
  });

  it('should detect month end (last 3 days)', () => {
    // June has 30 days
    expect(getTemporalFeatures('2024-06-28').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-06-30').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-06-27').isMonthEnd).toBe(false);
  });

  it('should handle month end for 31-day months', () => {
    // July has 31 days
    expect(getTemporalFeatures('2024-07-29').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-07-31').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-07-28').isMonthEnd).toBe(false);
  });

  it('should handle February in leap year', () => {
    // 2024 is a leap year, Feb has 29 days
    expect(getTemporalFeatures('2024-02-27').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-02-29').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-02-26').isMonthEnd).toBe(false);
  });

  it('should handle February in non-leap year', () => {
    // 2023 is not a leap year, Feb has 28 days
    expect(getTemporalFeatures('2023-02-26').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2023-02-28').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2023-02-25').isMonthEnd).toBe(false);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/features.test.ts`
Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/lib/features.ts`:

```typescript
export interface TemporalFeatures {
  dayOfWeek: number;       // 0=Sunday, 6=Saturday
  isMonday: boolean;
  isFriday: boolean;
  dayOfMonth: number;      // 1-31
  isMonthEnd: boolean;     // Last 3 days of month
  isMonthStart: boolean;   // First 3 days of month
}

/**
 * Calculate temporal features for a given date.
 * Uses UTC to avoid timezone issues.
 */
export function getTemporalFeatures(mentionDate: string): TemporalFeatures {
  const date = new Date(mentionDate + 'T12:00:00Z');
  const dayOfWeek = date.getUTCDay();
  const dayOfMonth = date.getUTCDate();

  // Get last day of month
  const lastDayOfMonth = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
  ).getUTCDate();

  return {
    dayOfWeek,
    isMonday: dayOfWeek === 1,
    isFriday: dayOfWeek === 5,
    dayOfMonth,
    isMonthEnd: dayOfMonth > lastDayOfMonth - 3,
    isMonthStart: dayOfMonth <= 3,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/features.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/features.ts src/__tests__/lib/features.test.ts
git commit -m "feat(e5.5): add getTemporalFeatures utility"
```

---

### Task 3: Add calculateDailyReturns and standardDeviation utilities

**Files:**
- Modify: `src/lib/features.ts`
- Test: `src/__tests__/lib/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/features.test.ts`:

```typescript
import { getTemporalFeatures, calculateDailyReturns, standardDeviation } from '../../lib/features.js';

describe('calculateDailyReturns', () => {
  it('should calculate returns from price array', () => {
    const prices = [100, 102, 101, 105];
    const returns = calculateDailyReturns(prices);

    expect(returns).toHaveLength(3);
    expect(returns[0]).toBeCloseTo(0.02, 4);    // (102-100)/100
    expect(returns[1]).toBeCloseTo(-0.0098, 4); // (101-102)/102
    expect(returns[2]).toBeCloseTo(0.0396, 4);  // (105-101)/101
  });

  it('should return empty array for single price', () => {
    expect(calculateDailyReturns([100])).toEqual([]);
  });

  it('should return empty array for empty input', () => {
    expect(calculateDailyReturns([])).toEqual([]);
  });
});

describe('standardDeviation', () => {
  it('should calculate sample standard deviation', () => {
    // Values: 2, 4, 4, 4, 5, 5, 7, 9
    // Mean: 5, Variance: 4, StdDev: 2
    const values = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(standardDeviation(values)).toBeCloseTo(2, 4);
  });

  it('should return 0 for single value', () => {
    expect(standardDeviation([5])).toBe(0);
  });

  it('should return 0 for empty array', () => {
    expect(standardDeviation([])).toBe(0);
  });

  it('should return 0 for identical values', () => {
    expect(standardDeviation([5, 5, 5, 5])).toBe(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/features.test.ts -t "calculateDailyReturns|standardDeviation"`
Expected: FAIL - functions not exported

**Step 3: Write minimal implementation**

Add to `src/lib/features.ts`:

```typescript
/**
 * Calculate daily returns from an array of prices.
 * Returns (price[i] - price[i-1]) / price[i-1] for each consecutive pair.
 */
export function calculateDailyReturns(prices: number[]): number[] {
  if (prices.length < 2) return [];

  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const ret = (prices[i] - prices[i - 1]) / prices[i - 1];
    returns.push(ret);
  }
  return returns;
}

/**
 * Calculate sample standard deviation.
 * Uses n-1 denominator (Bessel's correction).
 */
export function standardDeviation(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;

  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (n - 1);
  return Math.sqrt(variance);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/features.test.ts -t "calculateDailyReturns|standardDeviation"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/features.ts src/__tests__/lib/features.test.ts
git commit -m "feat(e5.6): add calculateDailyReturns and standardDeviation utilities"
```

---

## Phase 2: Price Range Activity

### Task 4: Add getPriceRange activity

**Files:**
- Modify: `src/activities/prices.ts`
- Test: `src/__tests__/activities/prices.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/prices.test.ts`:

```typescript
describe('getPriceRange', () => {
  beforeEach(() => {
    // Insert test prices
    const stmt = db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume,
        adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, ?, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `);

    stmt.run('SPY', '2024-06-10', 500, 500);
    stmt.run('SPY', '2024-06-11', 502, 502);
    stmt.run('SPY', '2024-06-12', 498, 498);
    stmt.run('SPY', '2024-06-13', 505, 505);
    stmt.run('SPY', '2024-06-14', 510, 510);
  });

  it('should return prices within date range', async () => {
    const prices = await getPriceRange('SPY', '2024-06-11', '2024-06-13');

    expect(prices).toHaveLength(3);
    expect(prices[0].date).toBe('2024-06-11');
    expect(prices[0].adjClose).toBe(502);
    expect(prices[2].date).toBe('2024-06-13');
    expect(prices[2].adjClose).toBe(505);
  });

  it('should return prices ordered by date ascending', async () => {
    const prices = await getPriceRange('SPY', '2024-06-10', '2024-06-14');

    expect(prices).toHaveLength(5);
    for (let i = 1; i < prices.length; i++) {
      expect(prices[i].date > prices[i - 1].date).toBe(true);
    }
  });

  it('should return empty array for unknown ticker', async () => {
    const prices = await getPriceRange('UNKNOWN', '2024-06-10', '2024-06-14');
    expect(prices).toEqual([]);
  });

  it('should return empty array for date range with no data', async () => {
    const prices = await getPriceRange('SPY', '2024-01-01', '2024-01-10');
    expect(prices).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/prices.test.ts -t "getPriceRange"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/prices.ts`:

```typescript
export interface PriceRow {
  ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjOpen: number;
  adjHigh: number;
  adjLow: number;
  adjClose: number;
  adjVolume: number;
}

/**
 * Get all prices for a ticker within a date range (inclusive).
 * Returns prices ordered by date ascending.
 */
export async function getPriceRange(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<PriceRow[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT
      ticker, date, open, high, low, close, volume,
      adj_open as adjOpen, adj_high as adjHigh,
      adj_low as adjLow, adj_close as adjClose,
      adj_volume as adjVolume
    FROM prices
    WHERE ticker = ?
      AND date >= ?
      AND date <= ?
    ORDER BY date ASC
  `).all(ticker.toUpperCase(), startDate, endDate) as PriceRow[];

  return rows;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/prices.test.ts -t "getPriceRange"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/prices.ts src/__tests__/activities/prices.test.ts
git commit -m "feat(e5.6): add getPriceRange activity for date range queries"
```

---

## Phase 3: Population Stats

### Task 5: Add getChannelPopulationStats activity

**Files:**
- Create: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/features.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { getChannelPopulationStats } from '../../activities/features.js';

describe('getChannelPopulationStats', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should return averages from latest channel_features snapshot', async () => {
    // Insert channel features for different dates
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.60, 1.2, 0.70);

    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 0.50, 0.8, 0.60);

    // Older snapshot (should be ignored)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-13', 0.40, 1.0, 0.50);

    const stats = await getChannelPopulationStats();

    expect(stats.avgAccuracy30d).toBeCloseTo(0.55, 2);      // (0.60 + 0.50) / 2
    expect(stats.avgVelocityTrend).toBeCloseTo(1.0, 2);     // (1.2 + 0.8) / 2
    expect(stats.avgConfidence30d).toBeCloseTo(0.65, 2);    // (0.70 + 0.60) / 2
  });

  it('should return defaults when no data exists', async () => {
    const stats = await getChannelPopulationStats();

    expect(stats.avgAccuracy30d).toBe(0.5);
    expect(stats.avgVelocityTrend).toBe(1.0);
    expect(stats.avgConfidence30d).toBe(0.5);
  });

  it('should exclude null accuracy values from average', async () => {
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.60, 1.0, 0.70);

    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_30d, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, NULL, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 1.0, 0.60);

    const stats = await getChannelPopulationStats();

    // Only ch1 has accuracy, so average is just 0.60
    expect(stats.avgAccuracy30d).toBeCloseTo(0.60, 2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelPopulationStats"`
Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/activities/features.ts`:

```typescript
import { getDatabase } from '../lib/db.js';

export interface ChannelPopulationStats {
  avgAccuracy30d: number;
  avgVelocityTrend: number;
  avgConfidence30d: number;
}

/**
 * Get population-level statistics from the latest channel_features snapshot.
 * Used as priors for cold-start channels.
 */
export async function getChannelPopulationStats(): Promise<ChannelPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(accuracy_30d) as avg_accuracy_30d,
      AVG(velocity_trend) as avg_velocity_trend,
      AVG(avg_confidence_30d) as avg_confidence_30d
    FROM channel_features
    WHERE date = (SELECT MAX(date) FROM channel_features)
      AND accuracy_30d IS NOT NULL
  `).get() as {
    avg_accuracy_30d: number | null;
    avg_velocity_trend: number | null;
    avg_confidence_30d: number | null;
  } | undefined;

  return {
    avgAccuracy30d: row?.avg_accuracy_30d ?? 0.5,
    avgVelocityTrend: row?.avg_velocity_trend ?? 1.0,
    avgConfidence30d: row?.avg_confidence_30d ?? 0.5,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelPopulationStats"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.2): add getChannelPopulationStats for cold-start priors"
```

---

### Task 6: Add getTickerPopulationStats activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getChannelPopulationStats, getTickerPopulationStats } from '../../activities/features.js';

describe('getTickerPopulationStats', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should return averages from latest ticker_aggregations snapshot', async () => {
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.0, 0.65, 0.55, 5);

    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('NVDA', '2024-06-14', 0.80, 3.0, 0.75, 0.60, 8);

    const stats = await getTickerPopulationStats();

    expect(stats.avgBullishRatio30d).toBeCloseTo(0.75, 2);
    expect(stats.avgMentionVelocity7d).toBeCloseTo(2.5, 2);
    expect(stats.avgWeightedConfidence30d).toBeCloseTo(0.70, 2);
    expect(stats.avgHitRate30d).toBeCloseTo(0.575, 2);
  });

  it('should return defaults when no data exists', async () => {
    const stats = await getTickerPopulationStats();

    expect(stats.avgBullishRatio30d).toBe(0.5);
    expect(stats.avgMentionVelocity7d).toBe(1.0);
    expect(stats.avgWeightedConfidence30d).toBe(0.5);
    expect(stats.avgHitRate30d).toBe(0.5);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getTickerPopulationStats"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
export interface TickerPopulationStats {
  avgBullishRatio30d: number;
  avgMentionVelocity7d: number;
  avgWeightedConfidence30d: number;
  avgHitRate30d: number;
}

/**
 * Get population-level statistics from the latest ticker_aggregations snapshot.
 * Used as priors for cold-start tickers.
 */
export async function getTickerPopulationStats(): Promise<TickerPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(bullish_ratio_30d) as avg_bullish_ratio_30d,
      AVG(mention_velocity_7d) as avg_mention_velocity_7d,
      AVG(weighted_avg_confidence_30d) as avg_weighted_confidence_30d,
      AVG(hit_rate_30d) as avg_hit_rate_30d
    FROM ticker_aggregations
    WHERE date = (SELECT MAX(date) FROM ticker_aggregations)
      AND bullish_ratio_30d IS NOT NULL
  `).get() as {
    avg_bullish_ratio_30d: number | null;
    avg_mention_velocity_7d: number | null;
    avg_weighted_confidence_30d: number | null;
    avg_hit_rate_30d: number | null;
  } | undefined;

  return {
    avgBullishRatio30d: row?.avg_bullish_ratio_30d ?? 0.5,
    avgMentionVelocity7d: row?.avg_mention_velocity_7d ?? 1.0,
    avgWeightedConfidence30d: row?.avg_weighted_confidence_30d ?? 0.5,
    avgHitRate30d: row?.avg_hit_rate_30d ?? 0.5,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getTickerPopulationStats"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.3): add getTickerPopulationStats for cold-start priors"
```

---

*Continued in Phase 4-6...*
