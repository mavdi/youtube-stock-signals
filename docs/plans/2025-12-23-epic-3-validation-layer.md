# Epic 3: Validation Layer

## Overview

Match predictions to actual price outcomes, calculate excess returns vs SPY, and determine hit/miss based on alpha generation.

**Status:** Needs redesign (current implementation uses single window, no market baseline)

**Dependencies:** E1 (mentions), E2 (price data + SPY baseline)

---

## E3.1: Outcome Schema

### Problem

Current `outcomes` table has single window, no SPY comparison, uses raw pct change.

### Solution

New normalized schema with one row per mention per window, including SPY baseline.

### Schema

```sql
DROP TABLE IF EXISTS outcomes;

CREATE TABLE IF NOT EXISTS outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mention_id INTEGER NOT NULL,
  window_days INTEGER NOT NULL,  -- 7, 30, 90, 180

  -- Prices
  price_at_mention REAL NOT NULL,
  price_at_window REAL NOT NULL,
  spy_at_mention REAL NOT NULL,
  spy_at_window REAL NOT NULL,

  -- Returns (as decimals, e.g., 0.05 = 5%)
  ticker_return REAL NOT NULL,
  spy_return REAL NOT NULL,
  excess_return REAL NOT NULL,

  -- Hit determination
  hit INTEGER NOT NULL,  -- 1 = hit, 0 = miss

  -- Metadata
  mention_date TEXT NOT NULL,
  window_date TEXT NOT NULL,
  scored_at TEXT NOT NULL,

  UNIQUE(mention_id, window_days),
  FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_outcomes_mention ON outcomes(mention_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_window ON outcomes(window_days);
CREATE INDEX IF NOT EXISTS idx_outcomes_scored ON outcomes(scored_at);
CREATE INDEX IF NOT EXISTS idx_outcomes_hit ON outcomes(hit);
```

### TypeScript Schema

```typescript
export const VALIDATION_WINDOWS = [7, 30, 90, 180] as const;
export type ValidationWindow = typeof VALIDATION_WINDOWS[number];

export const outcomeSchema = z.object({
  id: z.number().optional(),
  mentionId: z.number(),
  windowDays: z.number(),

  priceAtMention: z.number(),
  priceAtWindow: z.number(),
  spyAtMention: z.number(),
  spyAtWindow: z.number(),

  tickerReturn: z.number(),
  spyReturn: z.number(),
  excessReturn: z.number(),

  hit: z.boolean(),

  mentionDate: z.string(),
  windowDate: z.string(),
  scoredAt: z.string().datetime(),
});

export type Outcome = z.infer<typeof outcomeSchema>;
```

### Migration

Drop and rebuild (logic fundamentally changed):

```typescript
function migrateOutcomesSchema(db: Database.Database): void {
  db.exec('DROP TABLE IF EXISTS outcomes');
  db.exec(OUTCOMES_SCHEMA);
}
```

### Tests

- Schema created with all columns
- Unique constraint on (mention_id, window_days)
- Can insert outcomes for multiple windows of same mention
- Foreign key enforced (mention must exist)

---

## E3.2: Outcome Calculation

### Constants

```typescript
export const HIT_THRESHOLD = 0.02; // 2% excess return required for hit
```

### Core Calculation

```typescript
export interface OutcomeCalculation {
  tickerReturn: number;
  spyReturn: number;
  excessReturn: number;
  hit: boolean;
}

export function calculateOutcome(
  sentiment: 'bullish' | 'bearish',
  priceAtMention: number,
  priceAtWindow: number,
  spyAtMention: number,
  spyAtWindow: number
): OutcomeCalculation {
  // Guard against division by zero
  if (priceAtMention === 0 || spyAtMention === 0) {
    return {
      tickerReturn: 0,
      spyReturn: 0,
      excessReturn: 0,
      hit: false,
    };
  }

  const tickerReturn = (priceAtWindow - priceAtMention) / priceAtMention;
  const spyReturn = (spyAtWindow - spyAtMention) / spyAtMention;
  const excessReturn = tickerReturn - spyReturn;

  let hit: boolean;
  if (sentiment === 'bullish') {
    // Bullish hit = beat market by at least 2%
    hit = excessReturn >= HIT_THRESHOLD;
  } else {
    // Bearish hit = underperform market by at least 2%
    hit = excessReturn <= -HIT_THRESHOLD;
  }

  return { tickerReturn, spyReturn, excessReturn, hit };
}
```

### Examples

```
Example 1: Bullish HIT
  AAPL bullish prediction on 2024-06-01
  AAPL: $190 → $200 (30d) = +5.26%
  SPY:  $520 → $535 (30d) = +2.88%
  Excess return: +2.38%
  Hit: true (>= 2%)

Example 2: Bullish MISS (no alpha)
  MSFT bullish prediction on 2024-06-01
  MSFT: $400 → $412 (30d) = +3.00%
  SPY:  $520 → $535 (30d) = +2.88%
  Excess return: +0.12%
  Hit: false (< 2%, didn't beat market enough)

Example 3: Bullish MISS (wrong direction)
  TSLA bullish prediction on 2024-06-01
  TSLA: $180 → $165 (30d) = -8.33%
  SPY:  $520 → $535 (30d) = +2.88%
  Excess return: -11.21%
  Hit: false (negative, completely wrong)

Example 4: Bearish HIT
  NVDA bearish prediction on 2024-06-01
  NVDA: $120 → $115 (30d) = -4.17%
  SPY:  $520 → $535 (30d) = +2.88%
  Excess return: -7.05%
  Hit: true (<= -2%, correctly predicted underperformance)

Example 5: Bearish MISS
  AMD bearish prediction on 2024-06-01
  AMD: $160 → $170 (30d) = +6.25%
  SPY:  $520 → $535 (30d) = +2.88%
  Excess return: +3.37%
  Hit: false (positive excess, stock outperformed - wrong)
```

### Tests

- Bullish +5% ticker, +2% SPY → excess +3% → hit: true
- Bullish +3% ticker, +3% SPY → excess 0% → hit: false
- Bullish -2% ticker, +2% SPY → excess -4% → hit: false
- Bearish -5% ticker, +2% SPY → excess -7% → hit: true
- Bearish +5% ticker, +2% SPY → excess +3% → hit: false
- Zero price at mention → returns 0, hit: false

---

## E3.3: Hit Definition

### Summary

| Sentiment | Hit Condition | Meaning |
|-----------|---------------|---------|
| Bullish | `excessReturn >= 0.02` | Beat market by 2%+ |
| Bearish | `excessReturn <= -0.02` | Underperformed market by 2%+ |

### Edge Cases

| Scenario | Result |
|----------|--------|
| Bullish, ticker +10%, SPY +9% | Miss (only +1% excess) |
| Bullish, ticker +10%, SPY +5% | Hit (+5% excess) |
| Bearish, ticker -1%, SPY +1% | Miss (only -2%, exactly at threshold) |
| Bearish, ticker -5%, SPY +2% | Hit (-7% excess) |
| Bullish, ticker -5%, SPY -3% | Miss (-2% excess, wrong direction) |

### Threshold Rationale

2% threshold because:
- Must generate meaningful alpha to be considered a "hit"
- Filters out noise and random correlation
- Accounts for transaction costs in real trading
- Aligned with typical swing trade profit targets

---

## E3.4: Validate Mention Workflow

### Purpose

Validate all mature windows for a single mention.

### Implementation

```typescript
interface ValidationResult {
  mentionId: number;
  scored: number;
  pending: number;
  skipped: number;
}

async function validateMentionWorkflow(
  mentionId: number,
  ticker: string,
  sentiment: 'bullish' | 'bearish',
  mentionDate: string
): Promise<ValidationResult> {
  // Which windows are mature (enough time has passed)?
  const matureWindows = getValidatableWindows(mentionDate, VALIDATION_WINDOWS);

  // Which windows are already scored?
  const existingOutcomes = await getOutcomesForMention(mentionId);
  const scoredWindows = new Set(existingOutcomes.map(o => o.windowDays));

  // Only score windows that are mature AND not already scored
  const windowsToScore = matureWindows.filter(w => !scoredWindows.has(w));

  if (windowsToScore.length === 0) {
    return {
      mentionId,
      scored: 0,
      pending: VALIDATION_WINDOWS.length - matureWindows.length,
      skipped: 0
    };
  }

  // Need T+0 for all calculations
  const allWindows = [0, ...windowsToScore];

  // Get prices for ticker and SPY
  const prices = await getPricesWithBaseline(ticker, mentionDate, allWindows, 'SPY');

  // Check we have T+0 prices
  const tickerT0 = prices.ticker[0];
  const spyT0 = prices.baseline[0];

  if (!tickerT0 || !spyT0) {
    // Can't validate without base prices
    return {
      mentionId,
      scored: 0,
      pending: VALIDATION_WINDOWS.length - matureWindows.length,
      skipped: windowsToScore.length
    };
  }

  const outcomes: Outcome[] = [];
  let skipped = 0;

  for (const window of windowsToScore) {
    const tickerTW = prices.ticker[window];
    const spyTW = prices.baseline[window];

    if (!tickerTW || !spyTW) {
      // Missing price data for this window, skip
      skipped++;
      continue;
    }

    const calc = calculateOutcome(
      sentiment,
      tickerT0.price,
      tickerTW.price,
      spyT0.price,
      spyTW.price
    );

    outcomes.push({
      mentionId,
      windowDays: window,
      priceAtMention: tickerT0.price,
      priceAtWindow: tickerTW.price,
      spyAtMention: spyT0.price,
      spyAtWindow: spyTW.price,
      tickerReturn: calc.tickerReturn,
      spyReturn: calc.spyReturn,
      excessReturn: calc.excessReturn,
      hit: calc.hit,
      mentionDate,
      windowDate: addDays(mentionDate, window),
      scoredAt: new Date().toISOString(),
    });
  }

  // Save outcomes
  if (outcomes.length > 0) {
    await saveOutcomes(outcomes);
  }

  return {
    mentionId,
    scored: outcomes.length,
    pending: VALIDATION_WINDOWS.length - matureWindows.length,
    skipped
  };
}
```

### Helper: Get Validatable Windows

```typescript
function getValidatableWindows(
  mentionDate: string,
  windows: readonly number[]
): number[] {
  const today = new Date();
  const mention = new Date(mentionDate);
  const daysSince = Math.floor(
    (today.getTime() - mention.getTime()) / (1000 * 60 * 60 * 24)
  );

  return windows.filter(w => daysSince >= w);
}

// Examples:
// mentionDate = 40 days ago → [7, 30] are validatable
// mentionDate = 100 days ago → [7, 30, 90] are validatable
// mentionDate = 1 year ago → [7, 30, 90, 180] are validatable
// mentionDate = today → [] none validatable
```

### Tests

- Mention from 10 days ago: validates 7d window only
- Mention from 40 days ago: validates 7d and 30d windows
- Mention from 200 days ago: validates all 4 windows
- Already scored window: skipped (idempotent)
- Missing ticker price: skipped, others continue
- Missing SPY price: all windows skipped

---

## E3.5: Daily Batch Validation Workflow

### Purpose

Find all mentions with pending validations and process them.

### Query: Mentions with Pending Validation

```typescript
interface PendingMention {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  mentionDate: string;
  scoredWindows: number[];
}

async function getMentionsWithPendingValidation(): Promise<PendingMention[]> {
  const rows = await db.all(`
    SELECT
      m.id as mention_id,
      m.ticker,
      m.sentiment,
      date(v.published_at) as mention_date,
      GROUP_CONCAT(o.window_days) as scored_windows
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    LEFT JOIN outcomes o ON m.id = o.mention_id
    GROUP BY m.id
  `);

  const pending: PendingMention[] = [];
  const today = new Date();

  for (const row of rows) {
    const mentionDate = new Date(row.mention_date);
    const daysSince = Math.floor(
      (today.getTime() - mentionDate.getTime()) / (1000 * 60 * 60 * 24)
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
        sentiment: row.sentiment as 'bullish' | 'bearish',
        mentionDate: row.mention_date,
        scoredWindows
      });
    }
  }

  return pending;
}
```

### Batch Workflow

```typescript
interface ValidationReport {
  date: string;
  mentionsProcessed: number;
  windowsScored: number;
  windowsSkipped: number;
  errors: string[];
}

async function dailyValidationWorkflow(): Promise<ValidationReport> {
  const today = new Date().toISOString().split('T')[0];
  const pending = await getMentionsWithPendingValidation();

  let totalScored = 0;
  let totalSkipped = 0;
  const errors: string[] = [];

  for (const mention of pending) {
    try {
      const result = await validateMentionWorkflow(
        mention.mentionId,
        mention.ticker,
        mention.sentiment,
        mention.mentionDate
      );
      totalScored += result.scored;
      totalSkipped += result.skipped;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`Mention ${mention.mentionId}: ${msg}`);
    }
  }

  return {
    date: today,
    mentionsProcessed: pending.length,
    windowsScored: totalScored,
    windowsSkipped: totalSkipped,
    errors
  };
}
```

### Schedule

Run daily after price sync completes:

```typescript
// Run at 6pm ET (23:00 UTC) on weekdays, after 5pm price sync
const schedule = {
  spec: {
    cronExpressions: ['0 23 * * 1-5']
  }
};
```

### Tests

- Finds mentions with unscored mature windows
- Ignores mentions with all windows scored
- Ignores mentions with no mature windows yet
- Processes mentions in batch
- Errors don't stop batch (continues with next mention)
- Report includes counts and errors

---

## E3.6: Backfill Validation

### Purpose

When historical videos are extracted, validate all mature windows immediately (no waiting for daily batch).

### Integration

Hook into extraction workflow completion:

```typescript
async function extractVideoWorkflow(
  videoId: string,
  transcript: string
): Promise<ExtractionResult> {
  // ... existing extraction logic ...

  const mentions = await extractMentionsFromTranscript(videoId, transcript);

  // Save mentions
  const mentionIds = await saveMentions(mentions.map(m => ({
    ...m,
    videoId,
    extractedAt: new Date().toISOString()
  })));

  // Get video publish date
  const video = await getVideo(videoId);
  const mentionDate = video.publishedAt.split('T')[0];

  // Validate immediately for any mature windows
  for (let i = 0; i < mentions.length; i++) {
    const mentionId = mentionIds[i];
    const mention = mentions[i];

    await validateMentionWorkflow(
      mentionId,
      mention.ticker,
      mention.sentiment,
      mentionDate
    );
  }

  return { videoId, mentionsExtracted: mentions.length };
}
```

### Backfill Behavior

| Video Age | Windows Validated Immediately |
|-----------|------------------------------|
| Today | None (daily workflow later) |
| 10 days ago | 7d |
| 40 days ago | 7d, 30d |
| 100 days ago | 7d, 30d, 90d |
| 1 year ago | 7d, 30d, 90d, 180d (all) |

### Tests

- Video from 1 year ago: all 4 windows validated immediately
- Video from 3 days ago: 0 windows validated, 4 pending
- Video from 20 days ago: 7d validated, 3 pending
- Missing price data: windows skipped, not error

---

## E3.7: Price Target Validation (Deferred)

### Status

Deferred to post-MVP. Price target data is sparse and timeframe normalization is complex.

### Future Implementation Notes

When implemented:

```typescript
interface PriceTargetOutcome {
  mentionId: number;
  priceTarget: number;
  targetHit: boolean;
  highestPrice: number;  // max price reached in timeframe
  lowestPrice: number;   // min price reached in timeframe
  daysToHit: number | null;  // days to reach target, if hit
}

// Would need:
// 1. Normalize timeframe to days (E1.2.1)
// 2. Query price range (min, max) in window
// 3. Check if target was reached at any point
```

---

## Storage Activities

### Save Outcomes

```typescript
const saveOutcomeStmt = db.prepare(`
  INSERT INTO outcomes (
    mention_id, window_days,
    price_at_mention, price_at_window,
    spy_at_mention, spy_at_window,
    ticker_return, spy_return, excess_return,
    hit, mention_date, window_date, scored_at
  )
  VALUES (
    @mentionId, @windowDays,
    @priceAtMention, @priceAtWindow,
    @spyAtMention, @spyAtWindow,
    @tickerReturn, @spyReturn, @excessReturn,
    @hit, @mentionDate, @windowDate, @scoredAt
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
    scored_at = @scoredAt
`);

async function saveOutcomes(outcomes: Outcome[]): Promise<void> {
  const insertMany = db.transaction((items: Outcome[]) => {
    for (const outcome of items) {
      saveOutcomeStmt.run({
        ...outcome,
        hit: outcome.hit ? 1 : 0
      });
    }
  });
  insertMany(outcomes);
}
```

### Get Outcomes for Mention

```typescript
const getOutcomesForMentionStmt = db.prepare<[number]>(`
  SELECT * FROM outcomes WHERE mention_id = ?
`);

async function getOutcomesForMention(mentionId: number): Promise<Outcome[]> {
  const rows = getOutcomesForMentionStmt.all(mentionId);
  return rows.map(rowToOutcome);
}
```

### Useful Queries

```sql
-- Hit rate by window
SELECT
  window_days,
  COUNT(*) as total,
  SUM(hit) as hits,
  ROUND(AVG(hit) * 100, 2) as hit_rate_pct,
  ROUND(AVG(excess_return) * 100, 2) as avg_excess_pct
FROM outcomes
GROUP BY window_days;

-- Hit rate by channel (30d window)
SELECT
  c.name as channel,
  COUNT(*) as predictions,
  SUM(o.hit) as hits,
  ROUND(AVG(o.hit) * 100, 2) as hit_rate_pct
FROM outcomes o
JOIN mentions m ON o.mention_id = m.id
JOIN videos v ON m.video_id = v.id
JOIN channels c ON v.channel_id = c.id
WHERE o.window_days = 30
GROUP BY c.id
ORDER BY hit_rate_pct DESC;

-- Best performing predictions (highest excess return)
SELECT
  m.ticker,
  m.sentiment,
  o.window_days,
  ROUND(o.excess_return * 100, 2) as excess_pct,
  o.mention_date
FROM outcomes o
JOIN mentions m ON o.mention_id = m.id
WHERE o.hit = 1
ORDER BY o.excess_return DESC
LIMIT 20;
```

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E3.1 | New `outcomes` table with window_days, excess return, SPY baseline |
| E3.2 | `calculateOutcome()` function with excess return logic |
| E3.3 | Hit definition: bullish >= 2% excess, bearish <= -2% excess |
| E3.4 | `validateMentionWorkflow()` - validate mature windows for a mention |
| E3.5 | `dailyValidationWorkflow()` - batch process pending validations |
| E3.6 | Backfill integration - validate immediately after historical extraction |
| E3.7 | Deferred - price target validation skipped for MVP |

## Key Decisions

- **One row per mention per window** (normalized, flexible)
- **2% excess return threshold** (hardcoded for MVP)
- **Query by scored status** (resilient to errors, auto-retry)
- **Daily workflow after price sync** (6pm ET, after prices available)
- **Backfill validates immediately** (no waiting for batch)
- **Price target validation deferred** (sparse data, complex normalization)

## Execution Order

1. E3.1 first - schema migration
2. E3.2 second - calculation logic
3. E3.4 third - single mention validation
4. E3.5 fourth - daily batch workflow
5. E3.6 fifth - backfill integration
6. E3.3, E3.7 are definitions/deferred

## Dependencies

- E2.5: `getPricesWithBaseline()` for fetching ticker + SPY prices
- E2.6: Weekend/holiday handling for price lookups
- E1: Mentions table with ticker, sentiment, video relationship
