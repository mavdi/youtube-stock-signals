# Epic 3: Validation Layer Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Match predictions to price outcomes with multi-window validation (7, 30, 90, 180 days), SPY baseline comparison, and dynamic thresholds.

**Architecture:** New normalized outcomes table with one row per mention per window. Validation workflows query pending mentions, calculate excess returns vs SPY, and apply volatility-scaled hit thresholds. Single daily pipeline orchestrator chains price sync → validation.

**Tech Stack:** TypeScript, Temporal workflows, SQLite, Vitest, better-sqlite3

---

## Phase 1: Schema & Types

### Task 1: Add New Outcome Schema Types

**Files:**
- Modify: `src/lib/schema.ts`

**Step 1: Write the new outcome schema**

Add after the existing `outcomeSchema`:

```typescript
// Validation windows
export const VALIDATION_WINDOWS = [7, 30, 90, 180] as const;
export type ValidationWindow = (typeof VALIDATION_WINDOWS)[number];

// Outcome status
export type OutcomeStatus = 'validated' | 'delisted' | 'acquired' | 'missing_price';

// New multi-window outcome schema
export const outcomeV2Schema = z.object({
  id: z.number().optional(),
  mentionId: z.number(),
  windowDays: z.number(),

  // Prices (nullable for delisted/missing)
  priceAtMention: z.number().nullable(),
  priceAtWindow: z.number().nullable(),
  spyAtMention: z.number().nullable(),
  spyAtWindow: z.number().nullable(),

  // Returns (as decimals, e.g., 0.05 = 5%)
  tickerReturn: z.number().nullable(),
  spyReturn: z.number().nullable(),
  excessReturn: z.number().nullable(),

  // Hit determination
  hit: z.boolean(),
  thresholdUsed: z.number(),

  // Status
  status: z.enum(['validated', 'delisted', 'acquired', 'missing_price']),

  // Dates
  mentionDate: z.string(),
  windowDate: z.string(),
  scoredAt: z.string().datetime(),
});

export type OutcomeV2 = z.infer<typeof outcomeV2Schema>;
```

**Step 2: Run type check**

Run: `npm run build`
Expected: PASS (no type errors)

**Step 3: Commit**

```bash
git add src/lib/schema.ts
git commit -m "feat(e3.1): add OutcomeV2 schema with multi-window support"
```

---

### Task 2: Migrate Outcomes Table Schema

**Files:**
- Modify: `src/lib/db.ts`

**Step 1: Update SCHEMA constant**

Replace the outcomes table definition in the SCHEMA constant:

```sql
-- Accuracy outcomes (one row per mention per window)
CREATE TABLE IF NOT EXISTS outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mention_id INTEGER NOT NULL,
  window_days INTEGER NOT NULL,

  -- Prices
  price_at_mention REAL,
  price_at_window REAL,
  spy_at_mention REAL,
  spy_at_window REAL,

  -- Returns (decimals)
  ticker_return REAL,
  spy_return REAL,
  excess_return REAL,

  -- Hit determination
  hit INTEGER NOT NULL,
  threshold_used REAL NOT NULL,

  -- Status
  status TEXT NOT NULL DEFAULT 'validated',

  -- Dates
  mention_date TEXT NOT NULL,
  window_date TEXT NOT NULL,
  scored_at TEXT NOT NULL,

  UNIQUE(mention_id, window_days),
  FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_outcomes_mention ON outcomes(mention_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_window ON outcomes(window_days);
CREATE INDEX IF NOT EXISTS idx_outcomes_status ON outcomes(status);
CREATE INDEX IF NOT EXISTS idx_outcomes_scored ON outcomes(scored_at);
```

**Step 2: Add migration logic**

Add after the prices migration block (around line 203):

```typescript
// Migration: Upgrade outcomes table to V2 schema if needed
const outcomeColumns = db.prepare(`PRAGMA table_info(outcomes)`).all();
const outcomeColumnNames = outcomeColumns.map((c: any) => c.name);

if (!outcomeColumnNames.includes('window_days')) {
  // Old schema detected - drop and recreate
  db.exec(`DROP TABLE IF EXISTS outcomes`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS outcomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mention_id INTEGER NOT NULL,
      window_days INTEGER NOT NULL,
      price_at_mention REAL,
      price_at_window REAL,
      spy_at_mention REAL,
      spy_at_window REAL,
      ticker_return REAL,
      spy_return REAL,
      excess_return REAL,
      hit INTEGER NOT NULL,
      threshold_used REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'validated',
      mention_date TEXT NOT NULL,
      window_date TEXT NOT NULL,
      scored_at TEXT NOT NULL,
      UNIQUE(mention_id, window_days),
      FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_mention ON outcomes(mention_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_window ON outcomes(window_days)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_status ON outcomes(status)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_scored ON outcomes(scored_at)`);
}
```

**Step 3: Run tests**

Run: `npm test -- src/__tests__/lib/db.test.ts`
Expected: PASS

**Step 4: Commit**

```bash
git add src/lib/db.ts
git commit -m "feat(e3.1): migrate outcomes table to V2 schema"
```

---

### Task 3: Add OutcomeV2 Row Types and Activities

**Files:**
- Modify: `src/activities/db.ts`

**Step 1: Add OutcomeV2Row interface**

Add after `OutcomeRow` interface (around line 58):

```typescript
interface OutcomeV2Row {
  id: number;
  mention_id: number;
  window_days: number;
  price_at_mention: number | null;
  price_at_window: number | null;
  spy_at_mention: number | null;
  spy_at_window: number | null;
  ticker_return: number | null;
  spy_return: number | null;
  excess_return: number | null;
  hit: number;
  threshold_used: number;
  status: string;
  mention_date: string;
  window_date: string;
  scored_at: string;
}
```

**Step 2: Add conversion function**

Add after `outcomeRowToOutcome` function:

```typescript
function outcomeV2RowToOutcomeV2(row: OutcomeV2Row): OutcomeV2 {
  return {
    id: row.id,
    mentionId: row.mention_id,
    windowDays: row.window_days,
    priceAtMention: row.price_at_mention,
    priceAtWindow: row.price_at_window,
    spyAtMention: row.spy_at_mention,
    spyAtWindow: row.spy_at_window,
    tickerReturn: row.ticker_return,
    spyReturn: row.spy_return,
    excessReturn: row.excess_return,
    hit: row.hit === 1,
    thresholdUsed: row.threshold_used,
    status: row.status as OutcomeStatus,
    mentionDate: row.mention_date,
    windowDate: row.window_date,
    scoredAt: row.scored_at,
  };
}
```

**Step 3: Add import for OutcomeV2 and OutcomeStatus**

Update imports at top of file:

```typescript
import {
  videoSchema,
  mentionSchema,
  outcomeSchema,
  channelFeaturesSchema,
  outcomeV2Schema,
} from '../lib/schema.js';
import type {
  Channel,
  Video,
  Mention,
  Price,
  Outcome,
  ChannelFeatures,
  OutcomeV2,
  OutcomeStatus,
} from '../lib/schema.js';
```

**Step 4: Run type check**

Run: `npm run build`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/db.ts
git commit -m "feat(e3.1): add OutcomeV2 row types and conversion"
```

---

### Task 4: Add OutcomeV2 Database Activities

**Files:**
- Modify: `src/activities/db.ts`
- Test: `src/__tests__/activities/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/db.test.ts`:

```typescript
describe('OutcomeV2 operations', () => {
  it('saves and retrieves outcome with all fields', async () => {
    // Setup: create channel, video, mention
    await db.upsertChannel({
      id: 'ch1',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v1',
      channelId: 'ch1',
      title: 'Test Video',
      publishedAt: '2024-06-01T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v1',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.8,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-06-01',
    });

    const outcome: Omit<OutcomeV2, 'id'> = {
      mentionId,
      windowDays: 30,
      priceAtMention: 150.0,
      priceAtWindow: 165.0,
      spyAtMention: 500.0,
      spyAtWindow: 515.0,
      tickerReturn: 0.10,
      spyReturn: 0.03,
      excessReturn: 0.07,
      hit: true,
      thresholdUsed: 0.026,
      status: 'validated',
      mentionDate: '2024-06-01',
      windowDate: '2024-07-01',
      scoredAt: new Date().toISOString(),
    };

    await db.saveOutcomeV2(outcome);

    const retrieved = await db.getOutcomesForMention(mentionId);
    expect(retrieved).toHaveLength(1);
    expect(retrieved[0].windowDays).toBe(30);
    expect(retrieved[0].excessReturn).toBeCloseTo(0.07, 4);
    expect(retrieved[0].hit).toBe(true);
    expect(retrieved[0].status).toBe('validated');
  });

  it('enforces unique constraint on (mention_id, window_days)', async () => {
    // Setup already done in previous test or do fresh setup
    await db.upsertChannel({
      id: 'ch2',
      name: 'Test Channel 2',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v2',
      channelId: 'ch2',
      title: 'Test Video 2',
      publishedAt: '2024-06-01T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v2',
      ticker: 'MSFT',
      sentiment: 'bearish',
      confidence: 0.7,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-06-01',
    });

    const outcome: Omit<OutcomeV2, 'id'> = {
      mentionId,
      windowDays: 7,
      priceAtMention: 400.0,
      priceAtWindow: 380.0,
      spyAtMention: 500.0,
      spyAtWindow: 510.0,
      tickerReturn: -0.05,
      spyReturn: 0.02,
      excessReturn: -0.07,
      hit: true,
      thresholdUsed: 0.0125,
      status: 'validated',
      mentionDate: '2024-06-01',
      windowDate: '2024-06-08',
      scoredAt: new Date().toISOString(),
    };

    await db.saveOutcomeV2(outcome);

    // Second save with different data should upsert
    const updatedOutcome = { ...outcome, hit: false, excessReturn: -0.01 };
    await db.saveOutcomeV2(updatedOutcome);

    const retrieved = await db.getOutcomesForMention(mentionId);
    expect(retrieved).toHaveLength(1);
    expect(retrieved[0].hit).toBe(false); // Updated value
  });

  it('saves multiple windows for same mention', async () => {
    await db.upsertChannel({
      id: 'ch3',
      name: 'Test Channel 3',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v3',
      channelId: 'ch3',
      title: 'Test Video 3',
      publishedAt: '2024-01-01T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v3',
      ticker: 'NVDA',
      sentiment: 'bullish',
      confidence: 0.9,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-01-01',
    });

    const baseOutcome = {
      mentionId,
      priceAtMention: 500.0,
      spyAtMention: 470.0,
      status: 'validated' as const,
      mentionDate: '2024-01-01',
      scoredAt: new Date().toISOString(),
    };

    await db.saveOutcomesV2([
      { ...baseOutcome, windowDays: 7, priceAtWindow: 520, spyAtWindow: 475, tickerReturn: 0.04, spyReturn: 0.01, excessReturn: 0.03, hit: true, thresholdUsed: 0.0125, windowDate: '2024-01-08' },
      { ...baseOutcome, windowDays: 30, priceAtWindow: 550, spyAtWindow: 485, tickerReturn: 0.10, spyReturn: 0.03, excessReturn: 0.07, hit: true, thresholdUsed: 0.026, windowDate: '2024-01-31' },
      { ...baseOutcome, windowDays: 90, priceAtWindow: 600, spyAtWindow: 500, tickerReturn: 0.20, spyReturn: 0.06, excessReturn: 0.14, hit: true, thresholdUsed: 0.045, windowDate: '2024-04-01' },
    ]);

    const retrieved = await db.getOutcomesForMention(mentionId);
    expect(retrieved).toHaveLength(3);
    expect(retrieved.map(o => o.windowDays).sort()).toEqual([7, 30, 90]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/db.test.ts -t "OutcomeV2"`
Expected: FAIL with "db.saveOutcomeV2 is not a function"

**Step 3: Add DbActivities interface methods**

In `DbActivities` interface, add:

```typescript
// OutcomeV2 operations
saveOutcomeV2(outcome: Omit<OutcomeV2, 'id'>): Promise<number>;
saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void>;
getOutcomesForMention(mentionId: number): Promise<OutcomeV2[]>;
getScoredWindowsForMention(mentionId: number): Promise<number[]>;
```

**Step 4: Implement the activities**

In `createDbActivities`, add prepared statements:

```typescript
// Prepared statements for OutcomeV2
const saveOutcomeV2Stmt = db.prepare(`
  INSERT INTO outcomes (
    mention_id, window_days,
    price_at_mention, price_at_window,
    spy_at_mention, spy_at_window,
    ticker_return, spy_return, excess_return,
    hit, threshold_used, status,
    mention_date, window_date, scored_at
  )
  VALUES (
    @mentionId, @windowDays,
    @priceAtMention, @priceAtWindow,
    @spyAtMention, @spyAtWindow,
    @tickerReturn, @spyReturn, @excessReturn,
    @hit, @thresholdUsed, @status,
    @mentionDate, @windowDate, @scoredAt
  )
  ON CONFLICT(mention_id, window_days) DO UPDATE SET
    price_at_mention = @priceAtMention,
    price_at_window = @priceAtWindow,
    spy_at_mention = @spyAtMention,
    spy_at_window = @spyAtWindow,
    ticker_return = @tickerReturn,
    spy_return = @spyReturn,
    excess_return = @excessReturn,
    hit = @hit,
    threshold_used = @thresholdUsed,
    status = @status,
    scored_at = @scoredAt
`);

const getOutcomesForMentionStmt = db.prepare<[number]>(`
  SELECT * FROM outcomes WHERE mention_id = ? ORDER BY window_days
`);

const getScoredWindowsForMentionStmt = db.prepare<[number]>(`
  SELECT window_days FROM outcomes WHERE mention_id = ?
`);
```

Add implementations in return object:

```typescript
// OutcomeV2 operations
async saveOutcomeV2(outcome: Omit<OutcomeV2, 'id'>): Promise<number> {
  const result = saveOutcomeV2Stmt.run({
    mentionId: outcome.mentionId,
    windowDays: outcome.windowDays,
    priceAtMention: outcome.priceAtMention,
    priceAtWindow: outcome.priceAtWindow,
    spyAtMention: outcome.spyAtMention,
    spyAtWindow: outcome.spyAtWindow,
    tickerReturn: outcome.tickerReturn,
    spyReturn: outcome.spyReturn,
    excessReturn: outcome.excessReturn,
    hit: outcome.hit ? 1 : 0,
    thresholdUsed: outcome.thresholdUsed,
    status: outcome.status,
    mentionDate: outcome.mentionDate,
    windowDate: outcome.windowDate,
    scoredAt: outcome.scoredAt,
  });
  return result.lastInsertRowid as number;
},

async saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void> {
  const insertMany = db.transaction((items: Omit<OutcomeV2, 'id'>[]) => {
    for (const outcome of items) {
      saveOutcomeV2Stmt.run({
        mentionId: outcome.mentionId,
        windowDays: outcome.windowDays,
        priceAtMention: outcome.priceAtMention,
        priceAtWindow: outcome.priceAtWindow,
        spyAtMention: outcome.spyAtMention,
        spyAtWindow: outcome.spyAtWindow,
        tickerReturn: outcome.tickerReturn,
        spyReturn: outcome.spyReturn,
        excessReturn: outcome.excessReturn,
        hit: outcome.hit ? 1 : 0,
        thresholdUsed: outcome.thresholdUsed,
        status: outcome.status,
        mentionDate: outcome.mentionDate,
        windowDate: outcome.windowDate,
        scoredAt: outcome.scoredAt,
      });
    }
  });
  insertMany(outcomes);
},

async getOutcomesForMention(mentionId: number): Promise<OutcomeV2[]> {
  const rows = getOutcomesForMentionStmt.all(mentionId) as OutcomeV2Row[];
  return rows.map(outcomeV2RowToOutcomeV2);
},

async getScoredWindowsForMention(mentionId: number): Promise<number[]> {
  const rows = getScoredWindowsForMentionStmt.all(mentionId) as { window_days: number }[];
  return rows.map(r => r.window_days);
},
```

**Step 5: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/db.test.ts -t "OutcomeV2"`
Expected: PASS

**Step 6: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat(e3.1): add OutcomeV2 database activities"
```

---

## Phase 2: Calculation Logic

### Task 5: Create Dynamic Threshold Function

**Files:**
- Create: `src/lib/validation.ts`
- Test: `src/__tests__/lib/validation.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/validation.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { calculateHitThreshold } from '../../lib/validation.js';

describe('calculateHitThreshold', () => {
  describe('window scaling', () => {
    it('scales threshold with sqrt(time)', () => {
      const vol = 0.15; // 15% annualized

      const threshold7d = calculateHitThreshold(7, vol);
      const threshold30d = calculateHitThreshold(30, vol);

      // Threshold should scale with sqrt(window)
      const expectedRatio = Math.sqrt(30) / Math.sqrt(7);
      expect(threshold30d / threshold7d).toBeCloseTo(expectedRatio, 2);
    });

    it('produces expected thresholds at baseline vol', () => {
      const vol = 0.15;

      expect(calculateHitThreshold(7, vol)).toBeCloseTo(0.0125, 3);
      expect(calculateHitThreshold(30, vol)).toBeCloseTo(0.0259, 3);
      expect(calculateHitThreshold(90, vol)).toBeCloseTo(0.0448, 3);
      expect(calculateHitThreshold(180, vol)).toBeCloseTo(0.0634, 3);
    });
  });

  describe('volatility scaling', () => {
    it('scales threshold with volatility', () => {
      const lowVol = calculateHitThreshold(30, 0.10);
      const highVol = calculateHitThreshold(30, 0.30);

      expect(highVol / lowVol).toBeCloseTo(3.0, 1);
    });

    it('uses baseline when vol is null', () => {
      const withNull = calculateHitThreshold(30, null);
      const withBaseline = calculateHitThreshold(30, 0.15);

      expect(withNull).toBeCloseTo(withBaseline, 4);
    });
  });

  describe('minimum threshold', () => {
    it('enforces floor at MIN_THRESHOLD', () => {
      const veryLowVol = calculateHitThreshold(1, 0.01);
      expect(veryLowVol).toBeGreaterThanOrEqual(0.002);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/validation.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Implement calculateHitThreshold**

Create `src/lib/validation.ts`:

```typescript
// Constants calibrated from market data
const ANNUALIZED_VOL_BASELINE = 0.15; // ~15% long-term SPY vol
const SIGNIFICANCE_MULTIPLIER = 0.5; // Require half a standard deviation of alpha
const MIN_THRESHOLD = 0.002; // Floor at ~transaction cost
const TRADING_DAYS_PER_YEAR = 252;

/**
 * Calculate dynamic hit threshold based on volatility and holding period.
 *
 * Intuition: A "hit" should be excess return that exceeds what you'd expect
 * from random noise at this volatility level.
 *
 * @param windowDays - Holding period in days
 * @param spyRealizedVol - 20-day realized SPY volatility (annualized), null uses baseline
 * @returns Threshold as decimal (e.g., 0.02 = 2%)
 */
export function calculateHitThreshold(
  windowDays: number,
  spyRealizedVol: number | null
): number {
  // Use baseline if vol unavailable
  const vol = spyRealizedVol ?? ANNUALIZED_VOL_BASELINE;

  // Expected move scales with sqrt(time)
  // Daily vol = annual vol / sqrt(252)
  const dailyVol = vol / Math.sqrt(TRADING_DAYS_PER_YEAR);
  const windowVol = dailyVol * Math.sqrt(windowDays);

  // Threshold = fraction of expected move
  const threshold = SIGNIFICANCE_MULTIPLIER * windowVol;

  // Floor at transaction cost estimate
  return Math.max(threshold, MIN_THRESHOLD);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/validation.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/validation.ts src/__tests__/lib/validation.test.ts
git commit -m "feat(e3.2): add calculateHitThreshold with dynamic volatility scaling"
```

---

### Task 6: Add Outcome Calculation Function

**Files:**
- Modify: `src/lib/validation.ts`
- Modify: `src/__tests__/lib/validation.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/lib/validation.test.ts`:

```typescript
import { calculateHitThreshold, calculateOutcome } from '../../lib/validation.js';

describe('calculateOutcome', () => {
  const defaultVol = 0.15;

  describe('bullish predictions', () => {
    it('hits when excess return exceeds threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100, // priceAtMention
        110, // priceAtWindow (+10%)
        100, // spyAtMention
        103, // spyAtWindow (+3%)
        30,
        defaultVol
      );

      expect(result.tickerReturn).toBeCloseTo(0.10, 4);
      expect(result.spyReturn).toBeCloseTo(0.03, 4);
      expect(result.excessReturn).toBeCloseTo(0.07, 4);
      expect(result.hit).toBe(true);
    });

    it('misses when excess return below threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100, 102, // +2%
        100, 101, // +1%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(0.01, 4);
      expect(result.hit).toBe(false); // +1% < ~2.6% threshold
    });

    it('misses when stock underperforms', () => {
      const result = calculateOutcome(
        'bullish',
        100, 95, // -5%
        100, 103, // +3%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(-0.08, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('bearish predictions', () => {
    it('hits when stock underperforms by threshold', () => {
      const result = calculateOutcome(
        'bearish',
        100, 90, // -10%
        100, 103, // +3%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(-0.13, 4);
      expect(result.hit).toBe(true);
    });

    it('misses when stock outperforms', () => {
      const result = calculateOutcome(
        'bearish',
        100, 110, // +10%
        100, 105, // +5%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(0.05, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('handles zero price at mention', () => {
      const result = calculateOutcome('bullish', 0, 100, 100, 105, 30, 0.15);

      expect(result.tickerReturn).toBe(0);
      expect(result.hit).toBe(false);
    });

    it('handles zero SPY at mention', () => {
      const result = calculateOutcome('bullish', 100, 110, 0, 105, 30, 0.15);

      expect(result.spyReturn).toBe(0);
      expect(result.hit).toBe(false);
    });

    it('stores threshold used for audit', () => {
      const result = calculateOutcome('bullish', 100, 110, 100, 103, 30, 0.20);

      expect(result.thresholdUsed).toBeGreaterThan(0);
      expect(result.thresholdUsed).not.toEqual(0.02); // Not static
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/validation.test.ts -t "calculateOutcome"`
Expected: FAIL with "calculateOutcome is not exported"

**Step 3: Implement calculateOutcome**

Add to `src/lib/validation.ts`:

```typescript
export interface OutcomeCalculation {
  tickerReturn: number;
  spyReturn: number;
  excessReturn: number;
  hit: boolean;
  thresholdUsed: number;
}

/**
 * Calculate outcome for a prediction.
 *
 * @param sentiment - 'bullish' or 'bearish'
 * @param priceAtMention - Ticker price at mention date
 * @param priceAtWindow - Ticker price at window end
 * @param spyAtMention - SPY price at mention date
 * @param spyAtWindow - SPY price at window end
 * @param windowDays - Holding period
 * @param spyRealizedVol - Current volatility (null uses baseline)
 */
export function calculateOutcome(
  sentiment: 'bullish' | 'bearish',
  priceAtMention: number,
  priceAtWindow: number,
  spyAtMention: number,
  spyAtWindow: number,
  windowDays: number,
  spyRealizedVol: number | null
): OutcomeCalculation {
  // Guard against division by zero
  if (priceAtMention === 0 || spyAtMention === 0) {
    return {
      tickerReturn: 0,
      spyReturn: 0,
      excessReturn: 0,
      hit: false,
      thresholdUsed: 0,
    };
  }

  const tickerReturn = (priceAtWindow - priceAtMention) / priceAtMention;
  const spyReturn = (spyAtWindow - spyAtMention) / spyAtMention;
  const excessReturn = tickerReturn - spyReturn;

  // Dynamic threshold based on volatility and window
  const threshold = calculateHitThreshold(windowDays, spyRealizedVol);

  let hit: boolean;
  if (sentiment === 'bullish') {
    // Bullish hit = beat market by threshold amount
    hit = excessReturn >= threshold;
  } else {
    // Bearish hit = underperform market by threshold amount
    hit = excessReturn <= -threshold;
  }

  return { tickerReturn, spyReturn, excessReturn, hit, thresholdUsed: threshold };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/validation.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/validation.ts src/__tests__/lib/validation.test.ts
git commit -m "feat(e3.2): add calculateOutcome with excess return logic"
```

---

## Phase 3: Pending Mentions Query

### Task 7: Add Query for Mentions with Pending Validation

**Files:**
- Modify: `src/activities/db.ts`
- Modify: `src/__tests__/activities/db.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/db.test.ts`:

```typescript
describe('getMentionsWithPendingValidation', () => {
  it('returns mentions with unscored mature windows', async () => {
    // Setup: channel, video, mention from 40 days ago
    await db.upsertChannel({
      id: 'ch-pending',
      name: 'Pending Test Channel',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v-pending',
      channelId: 'ch-pending',
      title: 'Old Video',
      publishedAt: '2024-11-01T12:00:00Z', // ~40+ days before Dec 15
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v-pending',
      ticker: 'TSLA',
      sentiment: 'bullish',
      confidence: 0.85,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-11-01',
    });

    // Query as of Dec 15 - 7d and 30d should be mature
    const pending = await db.getMentionsWithPendingValidation('2024-12-15');

    const tslaMention = pending.find(p => p.mentionId === mentionId);
    expect(tslaMention).toBeDefined();
    expect(tslaMention?.ticker).toBe('TSLA');
    expect(tslaMention?.sentiment).toBe('bullish');
    expect(tslaMention?.mentionDate).toBe('2024-11-01');
  });

  it('excludes mentions with all windows scored', async () => {
    await db.upsertChannel({
      id: 'ch-scored',
      name: 'Scored Test Channel',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v-scored',
      channelId: 'ch-scored',
      title: 'Scored Video',
      publishedAt: '2024-11-01T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v-scored',
      ticker: 'AMD',
      sentiment: 'bearish',
      confidence: 0.7,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-11-01',
    });

    // Score all mature windows (7 and 30)
    await db.saveOutcomesV2([
      { mentionId, windowDays: 7, priceAtMention: 100, priceAtWindow: 95, spyAtMention: 500, spyAtWindow: 510, tickerReturn: -0.05, spyReturn: 0.02, excessReturn: -0.07, hit: true, thresholdUsed: 0.0125, status: 'validated', mentionDate: '2024-11-01', windowDate: '2024-11-08', scoredAt: new Date().toISOString() },
      { mentionId, windowDays: 30, priceAtMention: 100, priceAtWindow: 90, spyAtMention: 500, spyAtWindow: 515, tickerReturn: -0.10, spyReturn: 0.03, excessReturn: -0.13, hit: true, thresholdUsed: 0.026, status: 'validated', mentionDate: '2024-11-01', windowDate: '2024-12-01', scoredAt: new Date().toISOString() },
    ]);

    // Query as of Dec 15 - AMD should be excluded (all mature windows scored)
    const pending = await db.getMentionsWithPendingValidation('2024-12-15');

    const amdMention = pending.find(p => p.mentionId === mentionId);
    expect(amdMention).toBeUndefined();
  });

  it('excludes recent mentions with no mature windows', async () => {
    await db.upsertChannel({
      id: 'ch-recent',
      name: 'Recent Test Channel',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v-recent',
      channelId: 'ch-recent',
      title: 'Recent Video',
      publishedAt: '2024-12-14T12:00:00Z', // 1 day before query date
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v-recent',
      ticker: 'META',
      sentiment: 'bullish',
      confidence: 0.9,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-12-14',
    });

    // Query as of Dec 15 - no windows mature yet
    const pending = await db.getMentionsWithPendingValidation('2024-12-15');

    const metaMention = pending.find(p => p.mentionId === mentionId);
    expect(metaMention).toBeUndefined();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/db.test.ts -t "getMentionsWithPendingValidation"`
Expected: FAIL with "db.getMentionsWithPendingValidation is not a function"

**Step 3: Add interface and implementation**

In `DbActivities` interface, add:

```typescript
getMentionsWithPendingValidation(today: string): Promise<PendingMention[]>;
```

Add the type above the interface:

```typescript
export interface PendingMention {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  mentionDate: string;
  scoredWindows: number[];
}
```

In `createDbActivities`, add implementation:

```typescript
async getMentionsWithPendingValidation(today: string): Promise<PendingMention[]> {
  const VALIDATION_WINDOWS = [7, 30, 90, 180];

  // Get all mentions with their scored windows
  const rows = db.prepare(`
    SELECT
      m.id as mention_id,
      m.ticker,
      m.sentiment,
      m.mention_date,
      GROUP_CONCAT(o.window_days) as scored_windows
    FROM mentions m
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE m.mention_date IS NOT NULL
    GROUP BY m.id
  `).all() as {
    mention_id: number;
    ticker: string;
    sentiment: 'bullish' | 'bearish';
    mention_date: string;
    scored_windows: string | null;
  }[];

  const pending: PendingMention[] = [];
  const todayDate = new Date(today);

  for (const row of rows) {
    const mentionDate = new Date(row.mention_date);
    const daysSince = Math.floor(
      (todayDate.getTime() - mentionDate.getTime()) / (1000 * 60 * 60 * 24)
    );

    const scoredWindows: number[] = row.scored_windows
      ? row.scored_windows.split(',').map(Number)
      : [];

    // Which windows are mature?
    const matureWindows = VALIDATION_WINDOWS.filter(w => daysSince >= w);

    // Are any mature windows unscored?
    const unscoredMature = matureWindows.filter(w => !scoredWindows.includes(w));

    if (unscoredMature.length > 0) {
      pending.push({
        mentionId: row.mention_id,
        ticker: row.ticker,
        sentiment: row.sentiment,
        mentionDate: row.mention_date,
        scoredWindows,
      });
    }
  }

  return pending;
},
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/db.test.ts -t "getMentionsWithPendingValidation"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat(e3.5): add getMentionsWithPendingValidation query"
```

---

## Phase 4: Validation Workflows

### Task 8: Create Daily Validation Workflow

**Files:**
- Create: `src/workflows/dailyValidation.ts`
- Test: `src/__tests__/workflows/dailyValidation.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/dailyValidation.test.ts`:

```typescript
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
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/dailyValidation.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Implement dailyValidationWorkflow**

Create `src/workflows/dailyValidation.ts`:

```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type { PendingMention } from '../activities/db.js';
import type { Price, OutcomeV2 } from '../lib/schema.js';
import { VALIDATION_WINDOWS } from '../lib/schema.js';
import { calculateOutcome } from '../lib/validation.js';
import { getValidatableWindows, getPriceAt, getPricesWithBaseline } from '../lib/price-lookup.js';

interface ValidationActivities {
  getMentionsWithPendingValidation(today: string): Promise<PendingMention[]>;
  getScoredWindowsForMention(mentionId: number): Promise<number[]>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  getClosestPrice(ticker: string, date: string, lookbackDays?: number): Promise<Price | null>;
  saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void>;
}

const activities = proxyActivities<ValidationActivities>({
  startToCloseTimeout: '2m',
  retry: {
    maximumAttempts: 3,
  },
});

export interface ValidationReport {
  date: string;
  mentionsProcessed: number;
  windowsScored: number;
  windowsSkipped: number;
  errors: string[];
}

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export async function dailyValidationWorkflow(
  date: string
): Promise<ValidationReport> {
  log.info('Starting daily validation', { date });

  const pending = await activities.getMentionsWithPendingValidation(date);
  log.info('Found pending validations', { count: pending.length });

  let totalScored = 0;
  let totalSkipped = 0;
  const errors: string[] = [];

  for (const mention of pending) {
    try {
      const result = await validateMention(mention, date);
      totalScored += result.scored;
      totalSkipped += result.skipped;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`Mention ${mention.mentionId}: ${msg}`);
      log.error('Failed to validate mention', { mentionId: mention.mentionId, error: msg });
    }
  }

  log.info('Completed daily validation', {
    mentionsProcessed: pending.length,
    windowsScored: totalScored,
    windowsSkipped: totalSkipped,
    errors: errors.length,
  });

  return {
    date,
    mentionsProcessed: pending.length,
    windowsScored: totalScored,
    windowsSkipped: totalSkipped,
    errors,
  };
}

async function validateMention(
  mention: PendingMention,
  today: string
): Promise<{ scored: number; skipped: number }> {
  const { mentionId, ticker, sentiment, mentionDate, scoredWindows } = mention;

  // Which windows are mature and not already scored?
  const matureWindows = getValidatableWindows(mentionDate, VALIDATION_WINDOWS, today);
  const windowsToScore = matureWindows.filter(w => !scoredWindows.includes(w));

  if (windowsToScore.length === 0) {
    return { scored: 0, skipped: 0 };
  }

  // Need T+0 for all calculations
  const allWindows = [0, ...windowsToScore];

  // Get prices - build a minimal db adapter for price-lookup functions
  const dbAdapter = {
    getPrice: activities.getPrice,
    getClosestPrice: activities.getClosestPrice,
  };

  const prices = await getPricesWithBaseline(ticker, mentionDate, allWindows, dbAdapter);

  // Check we have T+0 prices
  const tickerT0 = prices.ticker[0];
  const spyT0 = prices.baseline[0];

  if (!tickerT0 || !spyT0) {
    log.warn('Missing base prices', { mentionId, ticker });
    return { scored: 0, skipped: windowsToScore.length };
  }

  const outcomes: Omit<OutcomeV2, 'id'>[] = [];
  let skipped = 0;

  for (const windowDays of windowsToScore) {
    const tickerTW = prices.ticker[windowDays];
    const spyTW = prices.baseline[windowDays];

    if (!tickerTW || !spyTW) {
      log.warn('Missing window prices', { mentionId, ticker, windowDays });
      skipped++;
      continue;
    }

    const calc = calculateOutcome(
      sentiment,
      tickerT0.price,
      tickerTW.price,
      spyT0.price,
      spyTW.price,
      windowDays,
      null // Use baseline volatility
    );

    outcomes.push({
      mentionId,
      windowDays,
      priceAtMention: tickerT0.price,
      priceAtWindow: tickerTW.price,
      spyAtMention: spyT0.price,
      spyAtWindow: spyTW.price,
      tickerReturn: calc.tickerReturn,
      spyReturn: calc.spyReturn,
      excessReturn: calc.excessReturn,
      hit: calc.hit,
      thresholdUsed: calc.thresholdUsed,
      status: 'validated',
      mentionDate,
      windowDate: addDays(mentionDate, windowDays),
      scoredAt: new Date().toISOString(),
    });
  }

  if (outcomes.length > 0) {
    await activities.saveOutcomesV2(outcomes);
  }

  return { scored: outcomes.length, skipped };
}
```

**Step 4: Add to workflow index**

Modify `src/workflows/index.ts` to export the new workflow:

```typescript
export { dailyValidationWorkflow } from './dailyValidation.js';
```

**Step 5: Run test to verify it passes**

Run: `npm run build && npm test -- src/__tests__/workflows/dailyValidation.test.ts`
Expected: PASS

**Step 6: Commit**

```bash
git add src/workflows/dailyValidation.ts src/workflows/index.ts src/__tests__/workflows/dailyValidation.test.ts
git commit -m "feat(e3.5): add dailyValidationWorkflow with multi-window support"
```

---

### Task 9: Delete Old scoreAccuracy Workflow

**Files:**
- Delete: `src/workflows/scoreAccuracy.ts`
- Delete: `src/__tests__/workflows/scoreAccuracy.test.ts`
- Modify: `src/workflows/index.ts`

**Step 1: Remove export from index**

Edit `src/workflows/index.ts` to remove scoreAccuracy export.

**Step 2: Delete the files**

```bash
rm src/workflows/scoreAccuracy.ts
rm src/__tests__/workflows/scoreAccuracy.test.ts
```

**Step 3: Run all tests to verify nothing breaks**

Run: `npm test`
Expected: PASS

**Step 4: Commit**

```bash
git add -A
git commit -m "refactor(e3.6): remove old scoreAccuracy workflow (replaced by dailyValidation)"
```

---

## Phase 5: Pipeline Orchestrator

### Task 10: Create Daily Pipeline Workflow

**Files:**
- Create: `src/workflows/dailyPipeline.ts`
- Test: `src/__tests__/workflows/dailyPipeline.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/dailyPipeline.test.ts`:

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyPipelineWorkflow } from '../../workflows/dailyPipeline.js';

describe('dailyPipelineWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('runs price sync then validation in sequence', async () => {
    const callOrder: string[] = [];

    const activities = {
      // Price sync activities
      getDistinctMentionTickers: async () => {
        callOrder.push('getDistinctMentionTickers');
        return ['AAPL'];
      },
      backfillPricesForTicker: async (ticker: string, start: string, end: string) => {
        callOrder.push(`backfillPricesForTicker:${ticker}`);
        return { ticker, fetched: 1, startDate: start, endDate: end };
      },
      // Validation activities
      getMentionsWithPendingValidation: async () => {
        callOrder.push('getMentionsWithPendingValidation');
        return [];
      },
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-pipeline',
        workflowId: 'test-pipeline-1',
      })
    );

    expect(result.success).toBe(true);
    expect(result.priceSync).toBeDefined();
    expect(result.validation).toBeDefined();

    // Verify ordering: price sync before validation
    const priceSyncIdx = callOrder.findIndex(c => c.includes('backfillPricesForTicker'));
    const validationIdx = callOrder.findIndex(c => c === 'getMentionsWithPendingValidation');
    expect(priceSyncIdx).toBeLessThan(validationIdx);
  });

  it('skips both phases on weekend', async () => {
    const activities = {
      getDistinctMentionTickers: async () => {
        throw new Error('Should not be called on weekend');
      },
      backfillPricesForTicker: async () => {
        throw new Error('Should not be called on weekend');
      },
      getMentionsWithPendingValidation: async () => {
        throw new Error('Should not be called on weekend');
      },
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline-weekend',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-14'], // Saturday
        taskQueue: 'test-pipeline-weekend',
        workflowId: 'test-pipeline-2',
      })
    );

    expect(result.success).toBe(true);
    expect(result.priceSync?.skipped).toBe(true);
    expect(result.validation).toBeNull();
  });

  it('reports failure if price sync fails', async () => {
    const activities = {
      getDistinctMentionTickers: async () => {
        throw new Error('Tiingo API down');
      },
      backfillPricesForTicker: async () => ({ ticker: '', fetched: 0, startDate: '', endDate: '' }),
      getMentionsWithPendingValidation: async () => [],
      getScoredWindowsForMention: async () => [],
      getPrice: async () => null,
      getClosestPrice: async () => null,
      saveOutcomesV2: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-pipeline-fail',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyPipelineWorkflow, {
        args: ['2024-12-16'],
        taskQueue: 'test-pipeline-fail',
        workflowId: 'test-pipeline-3',
      })
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Tiingo API down');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/dailyPipeline.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Implement dailyPipelineWorkflow**

Create `src/workflows/dailyPipeline.ts`:

```typescript
import { executeChild, log } from '@temporalio/workflow';
import { dailyPriceSyncWorkflow, type DailySyncResult } from './dailyPriceSync.js';
import { dailyValidationWorkflow, type ValidationReport } from './dailyValidation.js';

export interface DailyPipelineReport {
  date: string;
  priceSync: DailySyncResult | null;
  validation: ValidationReport | null;
  success: boolean;
  error?: string;
}

export async function dailyPipelineWorkflow(
  date: string
): Promise<DailyPipelineReport> {
  log.info('Starting daily pipeline', { date });

  const report: DailyPipelineReport = {
    date,
    priceSync: null,
    validation: null,
    success: false,
  };

  try {
    // Phase 1: Sync prices (E2.4)
    log.info('Phase 1: Price sync');
    report.priceSync = await executeChild(dailyPriceSyncWorkflow, {
      args: [date],
      workflowId: `daily-price-sync-${date}`,
    });

    // Skip validation if price sync was skipped (weekend)
    if (report.priceSync.skipped) {
      log.info('Skipping validation (price sync skipped)', { reason: report.priceSync.skipReason });
      report.success = true;
      return report;
    }

    // Phase 2: Validate mentions with mature windows (E3.5)
    log.info('Phase 2: Validation');
    report.validation = await executeChild(dailyValidationWorkflow, {
      args: [date],
      workflowId: `daily-validation-${date}`,
    });

    // Phase 3: Aggregations (E4.3) - TODO: Add when Epic 4 is built
    // log.info('Phase 3: Aggregations');
    // report.aggregations = await executeChild(dailyAggregationsWorkflow, { args: [date] });

    report.success = true;
    log.info('Daily pipeline completed successfully', {
      priceSyncTickers: report.priceSync.tickerCount,
      validationMentions: report.validation.mentionsProcessed,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    report.error = msg;
    log.error('Daily pipeline failed', { error: msg });
  }

  return report;
}
```

**Step 4: Add to workflow index**

Add export to `src/workflows/index.ts`:

```typescript
export { dailyPipelineWorkflow } from './dailyPipeline.js';
```

**Step 5: Run test to verify it passes**

Run: `npm run build && npm test -- src/__tests__/workflows/dailyPipeline.test.ts`
Expected: PASS

**Step 6: Commit**

```bash
git add src/workflows/dailyPipeline.ts src/workflows/index.ts src/__tests__/workflows/dailyPipeline.test.ts
git commit -m "feat(e3.8): add dailyPipelineWorkflow orchestrator"
```

---

## Phase 6: Delisted Resolution

### Task 11: Add Delisted Outcome Resolution

**Files:**
- Create: `src/activities/validation.ts`
- Test: `src/__tests__/activities/validation.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/validation.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { createDbActivities } from '../db.js';
import { resolveDelistedOutcomes } from '../validation.js';
import type { DelistingInfo } from '../tickers.js';

describe('resolveDelistedOutcomes', () => {
  let db: ReturnType<typeof createDbActivities>;

  beforeEach(() => {
    initDatabase(':memory:');
    db = createDbActivities(getDatabase());
  });

  it('creates outcomes with delisted status', async () => {
    // Setup: channel, video, mention
    await db.upsertChannel({
      id: 'ch1',
      name: 'Test',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v1',
      channelId: 'ch1',
      title: 'Test',
      publishedAt: '2024-01-15T12:00:00Z',
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v1',
      ticker: 'TWTR',
      sentiment: 'bearish',
      confidence: 0.8,
      extractedAt: new Date().toISOString(),
      mentionDate: '2024-01-15',
    });

    // Setup prices
    await db.savePrices([
      { ticker: 'TWTR', date: '2024-01-15', open: 50, high: 51, low: 49, close: 50, volume: 1000000, adjOpen: 50, adjHigh: 51, adjLow: 49, adjClose: 50, adjVolume: 1000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'TWTR', date: '2024-02-01', open: 35, high: 36, low: 34, close: 35, volume: 2000000, adjOpen: 35, adjHigh: 36, adjLow: 34, adjClose: 35, adjVolume: 2000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-01-15', open: 500, high: 505, low: 498, close: 500, volume: 50000000, adjOpen: 500, adjHigh: 505, adjLow: 498, adjClose: 500, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
      { ticker: 'SPY', date: '2024-02-01', open: 510, high: 512, low: 508, close: 510, volume: 50000000, adjOpen: 510, adjHigh: 512, adjLow: 508, adjClose: 510, adjVolume: 50000000, divCash: 0, splitFactor: 1, fetchedAt: new Date().toISOString() },
    ]);

    const delistingInfo: DelistingInfo = {
      ticker: 'TWTR',
      endDate: '2024-02-01',
    };

    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);
    expect(outcomes.length).toBeGreaterThan(0);

    // Check status is 'delisted'
    const outcome = outcomes[0];
    expect(outcome.status).toBe('delisted');
    expect(outcome.hit).toBe(true); // Bearish prediction on stock that dropped 30%
  });

  it('skips windows completed before delisting', async () => {
    // Setup: mention from 100+ days before delisting
    await db.upsertChannel({
      id: 'ch2',
      name: 'Test2',
      addedAt: new Date().toISOString(),
    });
    await db.saveVideo({
      id: 'v2',
      channelId: 'ch2',
      title: 'Test2',
      publishedAt: '2023-10-01T12:00:00Z', // ~4 months before delisting
      transcript: 'test',
      processedAt: null,
    });
    const mentionId = await db.saveMention({
      videoId: 'v2',
      ticker: 'OLD',
      sentiment: 'bullish',
      confidence: 0.7,
      extractedAt: new Date().toISOString(),
      mentionDate: '2023-10-01',
    });

    // Already scored 7d and 30d windows (normal validation)
    await db.saveOutcomesV2([
      { mentionId, windowDays: 7, priceAtMention: 100, priceAtWindow: 105, spyAtMention: 500, spyAtWindow: 505, tickerReturn: 0.05, spyReturn: 0.01, excessReturn: 0.04, hit: true, thresholdUsed: 0.0125, status: 'validated', mentionDate: '2023-10-01', windowDate: '2023-10-08', scoredAt: new Date().toISOString() },
      { mentionId, windowDays: 30, priceAtMention: 100, priceAtWindow: 110, spyAtMention: 500, spyAtWindow: 510, tickerReturn: 0.10, spyReturn: 0.02, excessReturn: 0.08, hit: true, thresholdUsed: 0.026, status: 'validated', mentionDate: '2023-10-01', windowDate: '2023-10-31', scoredAt: new Date().toISOString() },
    ]);

    const delistingInfo: DelistingInfo = {
      ticker: 'OLD',
      endDate: '2024-02-01',
    };

    // This should not create new outcomes for already-scored windows
    await resolveDelistedOutcomes(delistingInfo, db);

    const outcomes = await db.getOutcomesForMention(mentionId);
    // Should still only have 2 outcomes (7d and 30d from before)
    // 90d and 180d would be after delisting, handled by this function
    expect(outcomes.filter(o => o.status === 'validated')).toHaveLength(2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/validation.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Implement resolveDelistedOutcomes**

Create `src/activities/validation.ts`:

```typescript
import type { DbActivities } from './db.js';
import type { DelistingInfo } from './tickers.js';
import { VALIDATION_WINDOWS } from '../lib/schema.js';
import { calculateOutcome } from '../lib/validation.js';
import { getPriceAt } from '../lib/price-lookup.js';

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

/**
 * Resolve outcomes for a delisted ticker.
 * Uses price-based logic, not simple sentiment mapping.
 */
export async function resolveDelistedOutcomes(
  info: DelistingInfo,
  db: DbActivities
): Promise<void> {
  const { ticker, endDate } = info;

  // Get all mentions for this ticker
  // We need to query by ticker - add this if not exists
  const allMentions = await getMentionsForTicker(ticker, db);

  for (const mention of allMentions) {
    // Get already scored windows
    const scoredWindows = await db.getScoredWindowsForMention(mention.id!);

    // Get price at mention
    const priceAtMention = await getPriceAt(ticker, mention.mentionDate!, db);
    if (!priceAtMention) continue;

    for (const windowDays of VALIDATION_WINDOWS) {
      // Skip already scored
      if (scoredWindows.includes(windowDays)) continue;

      const windowEnd = addDays(mention.mentionDate!, windowDays);

      // Skip if window completed before delisting (normal validation handles these)
      if (windowEnd <= endDate) {
        continue;
      }

      // Window extends past delisting - use delisting date as endpoint
      const outcomeDate = endDate;

      // Get final price (last traded before delisting)
      const finalPrice = await getPriceAt(ticker, outcomeDate, db);
      if (!finalPrice) continue;

      // Get SPY prices
      const spyAtMention = await getPriceAt('SPY', mention.mentionDate!, db);
      const spyAtEnd = await getPriceAt('SPY', outcomeDate, db);
      if (!spyAtMention || !spyAtEnd) continue;

      const calc = calculateOutcome(
        mention.sentiment as 'bullish' | 'bearish',
        priceAtMention.price,
        finalPrice.price,
        spyAtMention.price,
        spyAtEnd.price,
        windowDays,
        null
      );

      await db.saveOutcomeV2({
        mentionId: mention.id!,
        windowDays,
        priceAtMention: priceAtMention.price,
        priceAtWindow: finalPrice.price,
        spyAtMention: spyAtMention.price,
        spyAtWindow: spyAtEnd.price,
        tickerReturn: calc.tickerReturn,
        spyReturn: calc.spyReturn,
        excessReturn: calc.excessReturn,
        hit: calc.hit,
        thresholdUsed: calc.thresholdUsed,
        status: 'delisted',
        mentionDate: mention.mentionDate!,
        windowDate: outcomeDate,
        scoredAt: new Date().toISOString(),
      });
    }
  }
}

/**
 * Helper to get mentions for a specific ticker.
 * Add this to DbActivities if needed.
 */
async function getMentionsForTicker(ticker: string, db: DbActivities) {
  // This requires adding getMentionsForTicker to DbActivities
  // For now, we'll use a workaround through getMentionsWithPendingValidation
  // or add the method
  const pending = await db.getMentionsWithPendingValidation('2099-12-31');
  return pending
    .filter(m => m.ticker.toUpperCase() === ticker.toUpperCase())
    .map(m => ({
      id: m.mentionId,
      sentiment: m.sentiment,
      mentionDate: m.mentionDate,
    }));
}
```

**Step 4: Add getMentionsByTicker to DbActivities (if needed)**

Add to `DbActivities` interface in `src/activities/db.ts`:

```typescript
getMentionsByTicker(ticker: string): Promise<Mention[]>;
```

Add implementation:

```typescript
const getMentionsByTickerStmt = db.prepare<[string]>(`
  SELECT id, video_id, ticker, sentiment, confidence, reasoning, extracted_at, mention_date, prediction, price_target, timeframe
  FROM mentions WHERE UPPER(ticker) = UPPER(?)
`);

// In return object:
async getMentionsByTicker(ticker: string): Promise<Mention[]> {
  const rows = getMentionsByTickerStmt.all(ticker) as MentionRow[];
  return rows.map(mentionRowToMention);
},
```

Update `resolveDelistedOutcomes` to use it:

```typescript
async function getMentionsForTicker(ticker: string, db: DbActivities) {
  return db.getMentionsByTicker(ticker);
}
```

**Step 5: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/validation.test.ts`
Expected: PASS

**Step 6: Run all tests**

Run: `npm test`
Expected: All tests PASS

**Step 7: Commit**

```bash
git add src/activities/validation.ts src/activities/db.ts src/__tests__/activities/validation.test.ts
git commit -m "feat(e3.10): add resolveDelistedOutcomes for delisted ticker handling"
```

---

## Phase 7: Cleanup & Integration

### Task 12: Update Worker Registration

**Files:**
- Modify: `src/worker.ts`
- Modify: `src/activities/index.ts`

**Step 1: Export new activities**

Update `src/activities/index.ts`:

```typescript
export { resolveDelistedOutcomes } from './validation.js';
```

**Step 2: Verify worker imports workflows**

Ensure `src/worker.ts` uses dynamic workflow imports:

```typescript
workflowsPath: require.resolve('./workflows'),
```

**Step 3: Run all tests**

Run: `npm test`
Expected: All PASS

**Step 4: Commit**

```bash
git add src/activities/index.ts src/worker.ts
git commit -m "chore(e3): register new validation activities and workflows"
```

---

### Task 13: Final Integration Test

**Files:**
- Modify: `src/__tests__/workflows/dailyValidation.test.ts`

**Step 1: Add integration test with real calculation**

Add to test file:

```typescript
it('correctly calculates bullish hit with SPY baseline', async () => {
  const savedOutcomes: Omit<OutcomeV2, 'id'>[] = [];

  // AAPL: $150 → $165 = +10%
  // SPY: $500 → $515 = +3%
  // Excess: +7%
  // 30d threshold at 15% vol ≈ 2.6%
  // Hit: true (7% > 2.6%)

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

  expect(outcome7d).toBeDefined();
  expect(outcome7d?.tickerReturn).toBeCloseTo(0.05, 2); // 157.5/150 - 1
  expect(outcome7d?.spyReturn).toBeCloseTo(0.01, 2); // 505/500 - 1
  expect(outcome7d?.excessReturn).toBeCloseTo(0.04, 2);
  expect(outcome7d?.hit).toBe(true); // 4% > 1.25% threshold

  expect(outcome30d).toBeDefined();
  expect(outcome30d?.tickerReturn).toBeCloseTo(0.10, 2);
  expect(outcome30d?.spyReturn).toBeCloseTo(0.03, 2);
  expect(outcome30d?.excessReturn).toBeCloseTo(0.07, 2);
  expect(outcome30d?.hit).toBe(true); // 7% > 2.6% threshold
});
```

**Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

**Step 3: Commit**

```bash
git add src/__tests__/workflows/dailyValidation.test.ts
git commit -m "test(e3): add integration test for validation calculation"
```

---

## Summary

| Task | Deliverable |
|------|-------------|
| 1 | `OutcomeV2` schema types in `schema.ts` |
| 2 | Outcomes table migration in `db.ts` |
| 3 | `OutcomeV2Row` types and conversion in `db.ts` |
| 4 | `saveOutcomeV2`, `saveOutcomesV2`, `getOutcomesForMention`, `getScoredWindowsForMention` |
| 5 | `calculateHitThreshold` in `validation.ts` |
| 6 | `calculateOutcome` in `validation.ts` |
| 7 | `getMentionsWithPendingValidation` in `db.ts` |
| 8 | `dailyValidationWorkflow` |
| 9 | Delete old `scoreAccuracyWorkflow` |
| 10 | `dailyPipelineWorkflow` orchestrator |
| 11 | `resolveDelistedOutcomes` |
| 12 | Activity registration |
| 13 | Integration test |

---

**Plan complete and saved to `docs/plans/2025-12-25-epic-3-implementation.md`.**

**Two execution options:**

1. **Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

2. **Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

**Which approach?**
