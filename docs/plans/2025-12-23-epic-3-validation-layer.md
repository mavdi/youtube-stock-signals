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

  -- Prices (nullable for delisted/acquired tickers)
  price_at_mention REAL,
  price_at_window REAL,
  spy_at_mention REAL,
  spy_at_window REAL,

  -- Returns (as decimals, e.g., 0.05 = 5%)
  ticker_return REAL,
  spy_return REAL,
  excess_return REAL,

  -- Hit determination
  hit INTEGER NOT NULL,  -- 1 = hit, 0 = miss

  -- Outcome status for audit trail
  status TEXT NOT NULL DEFAULT 'validated',
  -- 'validated' = normal price-based validation
  -- 'delisted' = ticker delisted, auto-resolved (see E2.7)
  -- 'acquired' = ticker acquired, auto-resolved
  -- 'missing_price' = could not validate due to missing data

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
CREATE INDEX IF NOT EXISTS idx_outcomes_status ON outcomes(status);

-- Track threshold used for audit (dynamic thresholds vary by window/volatility)
ALTER TABLE outcomes ADD COLUMN threshold_used REAL;
```

### TypeScript Schema

```typescript
export const VALIDATION_WINDOWS = [7, 30, 90, 180] as const;
export type ValidationWindow = typeof VALIDATION_WINDOWS[number];

export type OutcomeStatus = 'validated' | 'delisted' | 'acquired' | 'missing_price';

export const outcomeSchema = z.object({
  id: z.number().optional(),
  mentionId: z.number(),
  windowDays: z.number(),

  priceAtMention: z.number().nullable(),
  priceAtWindow: z.number().nullable(),
  spyAtMention: z.number().nullable(),
  spyAtWindow: z.number().nullable(),

  tickerReturn: z.number().nullable(),
  spyReturn: z.number().nullable(),
  excessReturn: z.number().nullable(),

  status: z.enum(['validated', 'delisted', 'acquired', 'missing_price']),

  hit: z.boolean(),
  thresholdUsed: z.number(),  // Dynamic threshold that was applied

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

### Dynamic Threshold

**Why not a static 2% threshold?**

1. **Volatility regime matters:** 2% excess in a 10% vol market is meaningful; in a 30% vol market it's noise.
2. **Window length matters:** Expected drift scales with √time. Using 2% for both 7d and 180d windows is inconsistent.
3. **Symmetric but returns aren't:** Stocks have positive drift (~7% annually). Bearish predictions fight the tide.

### Threshold Calculation

```typescript
// Constants calibrated from market data
const ANNUALIZED_VOL_BASELINE = 0.15;  // ~15% long-term SPY vol
const SIGNIFICANCE_MULTIPLIER = 0.5;   // Require half a standard deviation of alpha
const MIN_THRESHOLD = 0.002;           // Floor at ~transaction cost

/**
 * Calculate dynamic hit threshold based on:
 * 1. Current volatility regime (from SPY realized vol)
 * 2. Holding period (longer = more expected drift)
 *
 * Intuition: A "hit" should be excess return that exceeds
 * what you'd expect from random noise at this volatility level.
 */
export function calculateHitThreshold(
  windowDays: number,
  spyRealizedVol20d: number | null  // From E5.6, null uses baseline
): number {
  // Use baseline if vol unavailable
  const vol = spyRealizedVol20d ?? ANNUALIZED_VOL_BASELINE;

  // Expected move scales with sqrt(time)
  // Daily vol = annual vol / sqrt(252)
  const dailyVol = vol / Math.sqrt(252);
  const windowVol = dailyVol * Math.sqrt(windowDays);

  // Threshold = fraction of expected move
  // 0.5 * windowVol means "beat half a standard deviation"
  const threshold = SIGNIFICANCE_MULTIPLIER * windowVol;

  // Floor at transaction cost estimate
  return Math.max(threshold, MIN_THRESHOLD);
}

// Example thresholds at 15% annual vol:
// 7-day:   0.5 * 0.15/√252 * √7   = 1.25%
// 30-day:  0.5 * 0.15/√252 * √30  = 2.59%
// 90-day:  0.5 * 0.15/√252 * √90  = 4.48%
// 180-day: 0.5 * 0.15/√252 * √180 = 6.34%

// In high vol (25% annual):
// 30-day:  0.5 * 0.25/√252 * √30  = 4.31%
```

### Core Calculation

```typescript
export interface OutcomeCalculation {
  tickerReturn: number;
  spyReturn: number;
  excessReturn: number;
  hit: boolean;
  thresholdUsed: number;
}

export function calculateOutcome(
  sentiment: 'bullish' | 'bearish',
  priceAtMention: number,
  priceAtWindow: number,
  spyAtMention: number,
  spyAtWindow: number,
  windowDays: number,
  spyRealizedVol20d: number | null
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
  const threshold = calculateHitThreshold(windowDays, spyRealizedVol20d);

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
| Bullish | `excessReturn >= threshold` | Beat market by dynamic threshold |
| Bearish | `excessReturn <= -threshold` | Underperformed market by dynamic threshold |

The threshold varies by window and volatility (see E3.2). At 15% annual vol:

| Window | Threshold | Meaning |
|--------|-----------|---------|
| 7d | ~1.25% | Beat market by 1.25%+ |
| 30d | ~2.59% | Beat market by 2.6%+ |
| 90d | ~4.48% | Beat market by 4.5%+ |
| 180d | ~6.34% | Beat market by 6.3%+ |

### Edge Cases (at 30d window, 15% vol, threshold ≈ 2.6%)

| Scenario | Result |
|----------|--------|
| Bullish, ticker +10%, SPY +9% | Miss (only +1% excess < 2.6%) |
| Bullish, ticker +10%, SPY +5% | Hit (+5% excess >= 2.6%) |
| Bullish, ticker +3%, SPY +0% | Hit (+3% excess >= 2.6%) |
| Bearish, ticker -5%, SPY +2% | Hit (-7% excess <= -2.6%) |
| Bullish, ticker -5%, SPY -3% | Miss (-2% excess, wrong direction) |

### Threshold Rationale

Dynamic threshold because:
- **Volatility-aware:** In high-vol regimes, larger moves are noise; threshold scales up
- **Window-scaled:** Longer holding periods have more expected drift; threshold scales with √time
- **Statistically grounded:** Based on expected standard deviation of excess returns
- **Floor at transaction cost:** Never below ~0.2% to cover round-trip costs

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

## E3.6: Validation is Separate from Extraction

### Design Decision

**Extraction and validation are separate concerns.** The extraction workflow does NOT call validation inline.

**Rationale:**
1. **Separation of concerns** - Extraction is NLP (parse transcript). Validation is data joining (match prices). Different operations, different failure modes.
2. **Batch efficiency** - Validation is more efficient in batch (single query for many mentions) than inline (N queries during extraction).
3. **No wasted work** - During backfill, prices may not exist yet. Inline validation would skip everything, then Phase 3 redoes it all.
4. **Idempotency** - Can re-run validation without re-running extraction.
5. **Same code path** - Live and backfill use identical workflows, just different triggers.

### Extraction Workflow (Does NOT validate)

```typescript
async function extractVideoWorkflow(
  videoId: string,
  transcript: string
): Promise<ExtractionResult> {
  const mentions = await extractMentionsFromTranscript(videoId, transcript);

  // Save mentions with mention_date (from E1.2)
  const video = await getVideo(videoId);
  const mentionDate = normalizeToMarketDate(video.publishedAt);

  const mentionIds = await saveMentions(mentions.map(m => ({
    ...m,
    videoId,
    mentionDate,  // Stored explicitly
    extractedAt: new Date().toISOString()
  })));

  // NO validation here - that happens in dedicated workflows
  return { videoId, mentionsExtracted: mentions.length };
}
```

### When Validation Happens

| Scenario | Validation Trigger |
|----------|-------------------|
| Live (daily) | `dailyPipelineWorkflow` → `dailyValidationWorkflow` (E3.5) |
| Backfill | `fullBackfillWorkflow` Phase 3 → `backfillValidationWorkflow` (E8) |

Both call the same core `validateMentionWorkflow` (E3.4).

### Tests

- Extraction workflow does NOT call validateMentionWorkflow
- Mentions saved with mentionDate field
- Validation runs separately in batch workflows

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

## E3.8: Daily Pipeline Orchestrator

### Purpose

Single workflow that orchestrates all daily operations in correct order, replacing independent cron schedules.

### The Problem with Independent Crons

Independent schedules risk race conditions:
- Price sync at 5pm, validation at 6pm, aggregations at 7pm
- If price sync takes 90 minutes, validation runs with stale data
- No visibility into pipeline health

### Solution: Single Orchestrator

```typescript
async function dailyPipelineWorkflow(): Promise<DailyPipelineReport> {
  const report: DailyPipelineReport = {
    date: getTodayDate(),
    priceSync: null,
    validation: null,
    aggregations: null,
    success: false,
  };

  try {
    // Phase 1: Sync prices (E2.4)
    report.priceSync = await executeChild(dailyPriceSyncWorkflow);

    // Phase 2: Validate mentions with mature windows (E3.5)
    report.validation = await executeChild(dailyValidationWorkflow);

    // Phase 3: Rebuild aggregations (E4.3)
    report.aggregations = await executeChild(dailyAggregationsWorkflow);

    report.success = true;
  } catch (error) {
    report.error = error.message;
  }

  return report;
}

interface DailyPipelineReport {
  date: string;
  priceSync: DailySyncReport | null;
  validation: ValidationReport | null;
  aggregations: AggregationReport | null;
  success: boolean;
  error?: string;
}
```

### Schedule

Single cron at 5pm ET on weekdays:

```typescript
const schedule = {
  spec: {
    cronExpressions: ['0 22 * * 1-5']  // Mon-Fri at 22:00 UTC = 5pm ET
  }
};
```

### Benefits

1. **Guaranteed ordering** - Validation waits for prices, aggregations wait for outcomes
2. **Single failure point** - One workflow to monitor instead of three
3. **Atomic pipeline** - Either full success or clear failure
4. **Unified reporting** - Complete picture of daily processing

### Tests

- Pipeline runs E2.4 → E3.5 → E4.3 in sequence
- Failure in E2.4 prevents E3.5 from running
- Report captures all phase results
- Single cron triggers entire pipeline

---

## E3.10: Delisted Ticker Outcome Resolution

### Purpose

Resolve outcomes for tickers that were delisted or acquired. Detection happens in E2.7; this section handles the actual outcome calculation using the new outcomes schema.

### Why Price-Based (Not Sentiment-Based)

The simple logic "bearish=hit, bullish=miss" has problems:

| Scenario | Simple Logic | Price-Based Logic |
|----------|--------------|-------------------|
| Acquired at 40% premium | Bullish = miss ❌ | Bullish = hit ✓ |
| Slow decline then delist | Bearish = hit | Bearish = hit (with actual return) |
| Rally then crash to delist | Bullish = miss | Depends on timing/actual return |

Price-based outcomes capture what actually happened, not what we assume from the final state.

### Implementation

```typescript
async function resolveDelistedOutcomes(
  ticker: string,
  info: DelistingInfo  // From E2.7 detection
): Promise<void> {
  const mentions = await getMentionsForTicker(ticker);

  for (const mention of mentions) {
    // Get price at mention
    const priceAtMention = await getPriceAt(ticker, mention.mentionDate);
    if (!priceAtMention) continue;

    for (const windowDays of VALIDATION_WINDOWS) {
      const windowEnd = addDays(mention.mentionDate, windowDays);

      if (windowEnd <= info.endDate) {
        // Window completed before delisting - handled by regular validation
        continue;
      }

      // Window extends past delisting - use delisting date as endpoint
      const outcomeDate = info.endDate;

      // Determine final price
      let finalPrice: number;
      if (info.delistingType === 'acquisition' && info.acquisitionPremium) {
        // Use acquisition price
        finalPrice = info.lastPrice * (1 + info.acquisitionPremium);
      } else {
        // Use last traded price
        finalPrice = info.lastPrice;
      }

      // Calculate return to delisting
      const tickerReturn = (finalPrice - priceAtMention.price) / priceAtMention.price;

      // Get SPY return for same period
      const spyAtMention = await getPriceAt('SPY', mention.mentionDate);
      const spyAtEnd = await getPriceAt('SPY', outcomeDate);
      if (!spyAtMention || !spyAtEnd) continue;

      const spyReturn = (spyAtEnd.price - spyAtMention.price) / spyAtMention.price;
      const excessReturn = tickerReturn - spyReturn;

      // Use dynamic threshold
      const threshold = calculateHitThreshold(windowDays, null);

      const hit = mention.sentiment === 'bullish'
        ? excessReturn >= threshold
        : excessReturn <= -threshold;

      await saveOutcome({
        mentionId: mention.id,
        windowDays,
        priceAtMention: priceAtMention.price,
        priceAtWindow: finalPrice,
        spyAtMention: spyAtMention.price,
        spyAtWindow: spyAtEnd.price,
        tickerReturn,
        spyReturn,
        excessReturn,
        hit,
        status: info.delistingType === 'acquisition' ? 'acquired' : 'delisted',
        mentionDate: mention.mentionDate,
        windowDate: outcomeDate,  // Actual date used, not theoretical window end
        thresholdUsed: threshold,
      });
    }
  }
}
```

### Integration with Weekly Workflow

Called after E2.7 detection:

```typescript
async function weeklyTickerMaintenanceWorkflow(): Promise<void> {
  // Refresh valid_tickers from Tiingo (E1)
  await refreshTiingoCache();

  // Detect newly delisted tickers (E2.7)
  const delisted = await detectDelistedTickers();

  // Resolve outcomes for delisted tickers (E3.10)
  for (const ticker of delisted) {
    await resolveDelistedOutcomes(ticker.ticker, ticker);
  }
}
```

### Tests

- Delisted ticker outcomes use last traded price
- Acquired ticker outcomes use acquisition premium if available
- Outcome status set to 'delisted' or 'acquired'
- Already-resolved outcomes not duplicated
- Windows completed before delisting skipped (handled by regular validation)
- Dynamic threshold applied correctly

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E3.1 | New `outcomes` table with window_days, excess return, SPY baseline, status field |
| E3.2 | `calculateOutcome()` function with dynamic threshold based on volatility |
| E3.3 | Hit definition: bullish >= threshold excess, bearish <= -threshold excess |
| E3.4 | `validateMentionWorkflow()` - validate mature windows for a mention |
| E3.5 | `dailyValidationWorkflow()` - batch process pending validations |
| E3.6 | Validation separated from extraction (clean separation of concerns) |
| E3.7 | Deferred - price target validation skipped for MVP |
| E3.8 | `dailyPipelineWorkflow()` - single orchestrator for E2.4 → E3.5 → E4.3 |
| E3.10 | `resolveDelistedOutcomes()` - handle delisted/acquired ticker outcomes (uses E2.7 detection) |

## Key Decisions

- **One row per mention per window** (normalized, flexible)
- **Dynamic excess return threshold** - volatility-normalized, window-scaled (see E3.2)
- **Threshold stored per outcome** - `threshold_used` column for audit and reproducibility
- **Outcome status field** for audit trail (validated, delisted, acquired, missing_price)
- **Extraction and validation separated** - different concerns, different workflows
- **Single pipeline orchestrator** - guarantees ordering, simplifies monitoring
- **Price target validation deferred** (sparse data, complex normalization)
- **Delisted ticker resolution** uses price-based logic, not simple sentiment mapping

## Execution Order

1. E3.1 first - schema migration
2. E3.2 second - calculation logic (includes dynamic threshold)
3. E3.4 third - single mention validation
4. E3.5 fourth - daily batch workflow
5. E3.6 fifth - update extraction workflow to NOT validate
6. E3.8 sixth - pipeline orchestrator
7. E3.10 seventh - delisted ticker outcome resolution
8. E3.3, E3.7 are definitions/deferred

## Dependencies

- E2.4: `dailyPriceSyncWorkflow()` - called by E3.8
- E2.5: `getPricesWithBaseline()` for fetching ticker + SPY prices
- E2.6: Weekend/holiday handling for price lookups
- E2.7: `detectDelistedTickers()` - used by E3.10
- E1: Mentions table with ticker, sentiment, mention_date
- E4.3: `dailyAggregationsWorkflow()` - called by E3.8

---

## E3.9: Test Suite

### Dynamic Threshold Tests

```typescript
// tests/unit/validation/dynamic-threshold.test.ts

describe('calculateHitThreshold', () => {
  describe('window scaling', () => {
    it('should scale threshold with sqrt(time)', () => {
      const vol = 0.15;  // 15% annualized

      const threshold7d = calculateHitThreshold(7, vol);
      const threshold30d = calculateHitThreshold(30, vol);
      const threshold90d = calculateHitThreshold(90, vol);

      // Threshold should scale with sqrt(window)
      const ratio30to7 = threshold30d / threshold7d;
      const expectedRatio = Math.sqrt(30) / Math.sqrt(7);
      expect(ratio30to7).toBeCloseTo(expectedRatio, 2);

      const ratio90to30 = threshold90d / threshold30d;
      const expectedRatio90 = Math.sqrt(90) / Math.sqrt(30);
      expect(ratio90to30).toBeCloseTo(expectedRatio90, 2);
    });

    it('should produce expected thresholds at baseline vol', () => {
      const vol = 0.15;

      expect(calculateHitThreshold(7, vol)).toBeCloseTo(0.0125, 3);   // ~1.25%
      expect(calculateHitThreshold(30, vol)).toBeCloseTo(0.0259, 3);  // ~2.59%
      expect(calculateHitThreshold(90, vol)).toBeCloseTo(0.0448, 3);  // ~4.48%
      expect(calculateHitThreshold(180, vol)).toBeCloseTo(0.0634, 3); // ~6.34%
    });
  });

  describe('volatility scaling', () => {
    it('should scale threshold with volatility', () => {
      const lowVol = calculateHitThreshold(30, 0.10);
      const highVol = calculateHitThreshold(30, 0.30);

      expect(highVol / lowVol).toBeCloseTo(3.0, 1);
    });

    it('should use baseline when vol is null', () => {
      const withNull = calculateHitThreshold(30, null);
      const withBaseline = calculateHitThreshold(30, 0.15);

      expect(withNull).toBeCloseTo(withBaseline, 4);
    });
  });

  describe('minimum threshold', () => {
    it('should enforce floor at MIN_THRESHOLD', () => {
      const veryLowVol = calculateHitThreshold(7, 0.01);
      expect(veryLowVol).toBeGreaterThanOrEqual(0.002);
    });
  });
});
```

### Outcome Calculation Tests

```typescript
// tests/unit/validation/outcome-calculation.test.ts

describe('calculateOutcome', () => {
  const defaultParams = {
    windowDays: 30,
    spyRealizedVol20d: 0.15
  };

  describe('bullish predictions', () => {
    it('should hit when excess return exceeds threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100,   // priceAtMention
        110,   // priceAtWindow (+10%)
        100,   // spyAtMention
        103,   // spyAtWindow (+3%)
        defaultParams.windowDays,
        defaultParams.spyRealizedVol20d
      );

      expect(result.tickerReturn).toBeCloseTo(0.10, 4);
      expect(result.spyReturn).toBeCloseTo(0.03, 4);
      expect(result.excessReturn).toBeCloseTo(0.07, 4);
      expect(result.hit).toBe(true);
    });

    it('should miss when excess return below threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100, 102,  // +2%
        100, 101,  // +1%
        30, 0.15
      );

      expect(result.excessReturn).toBeCloseTo(0.01, 4);
      expect(result.hit).toBe(false);  // +1% < ~2.6% threshold
    });

    it('should miss when stock underperforms', () => {
      const result = calculateOutcome(
        'bullish',
        100, 95,   // -5%
        100, 103,  // +3%
        30, 0.15
      );

      expect(result.excessReturn).toBeCloseTo(-0.08, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('bearish predictions', () => {
    it('should hit when stock underperforms by threshold', () => {
      const result = calculateOutcome(
        'bearish',
        100, 90,   // -10%
        100, 103,  // +3%
        30, 0.15
      );

      expect(result.excessReturn).toBeCloseTo(-0.13, 4);
      expect(result.hit).toBe(true);  // -13% <= -2.6% threshold
    });

    it('should miss when stock outperforms', () => {
      const result = calculateOutcome(
        'bearish',
        100, 110,  // +10%
        100, 105,  // +5%
        30, 0.15
      );

      expect(result.excessReturn).toBeCloseTo(0.05, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('should handle zero price at mention', () => {
      const result = calculateOutcome('bullish', 0, 100, 100, 105, 30, 0.15);

      expect(result.tickerReturn).toBe(0);
      expect(result.hit).toBe(false);
    });

    it('should store threshold used for audit', () => {
      const result = calculateOutcome('bullish', 100, 110, 100, 103, 30, 0.20);

      expect(result.thresholdUsed).toBeGreaterThan(0);
      expect(result.thresholdUsed).not.toEqual(0.02);  // Not static
    });
  });
});
```

### Outcome Maturity Tests

```typescript
// tests/unit/validation/outcome-maturity.test.ts

describe('Outcome Maturity', () => {
  describe('getValidatableWindows', () => {
    it('should only return windows that have passed', () => {
      const mentionDate = '2024-06-01';

      // 40 days later
      const today = new Date('2024-07-11');
      jest.setSystemTime(today);

      const validatable = getValidatableWindows(mentionDate, [7, 30, 90, 180]);

      expect(validatable).toEqual([7, 30]);
      expect(validatable).not.toContain(90);
      expect(validatable).not.toContain(180);
    });

    it('should return empty for recent mentions', () => {
      const mentionDate = '2024-07-10';
      jest.setSystemTime(new Date('2024-07-11'));

      const validatable = getValidatableWindows(mentionDate, [7, 30, 90, 180]);

      expect(validatable).toEqual([]);
    });

    it('should return all windows for old mentions', () => {
      const mentionDate = '2024-01-01';
      jest.setSystemTime(new Date('2024-07-11'));

      const validatable = getValidatableWindows(mentionDate, [7, 30, 90, 180]);

      expect(validatable).toEqual([7, 30, 90, 180]);
    });
  });

  describe('validateMentionWorkflow', () => {
    it('should skip already scored windows', async () => {
      const db = await createTestDatabase();
      const mentionId = await insertMention(db, { date: '2024-01-01' });

      // Pre-score 7d window
      await insertOutcome(db, { mentionId, windowDays: 7, hit: true });

      jest.setSystemTime(new Date('2024-02-15'));

      const result = await validateMentionWorkflow(mentionId, 'AAPL', 'bullish', '2024-01-01');

      // Should score 30d but skip 7d
      expect(result.scored).toBe(1);  // Only 30d
      expect(result.skipped).toBe(0);
    });
  });
});
```

### Integration Tests

```typescript
// tests/integration/validation-pipeline.test.ts

describe('Validation Pipeline Integration', () => {
  it('should validate only mature windows in daily workflow', async () => {
    const db = await createTestDatabase();
    const snapshotDate = '2024-06-30';

    // Insert mentions at different dates
    await insertMention(db, { date: '2024-06-20', ticker: 'AAPL' });  // 10 days - only 7d mature
    await insertMention(db, { date: '2024-05-15', ticker: 'MSFT' });  // 46 days - 7d, 30d mature
    await insertMention(db, { date: '2024-01-01', ticker: 'GOOGL' }); // 181 days - all mature

    await seedPrices(db, ['AAPL', 'MSFT', 'GOOGL', 'SPY']);
    await dailyValidationWorkflow(db, { snapshotDate });

    const outcomes = await getAllOutcomes(db);

    // AAPL: only 7d
    const aaplOutcomes = outcomes.filter(o => o.ticker === 'AAPL');
    expect(aaplOutcomes.map(o => o.windowDays)).toEqual([7]);

    // MSFT: 7d and 30d
    const msftOutcomes = outcomes.filter(o => o.ticker === 'MSFT');
    expect(msftOutcomes.map(o => o.windowDays).sort()).toEqual([7, 30]);

    // GOOGL: all windows
    const googlOutcomes = outcomes.filter(o => o.ticker === 'GOOGL');
    expect(googlOutcomes.map(o => o.windowDays).sort()).toEqual([7, 30, 90, 180]);
  });

  it('should store dynamic threshold used per outcome', async () => {
    const db = await createTestDatabase();

    // High vol environment
    await seedSpyVolatility(db, { date: '2024-06-01', realizedVol20d: 0.25 });

    await insertMention(db, { date: '2024-05-01', ticker: 'AAPL' });
    await seedPrices(db, ['AAPL', 'SPY']);

    await dailyValidationWorkflow(db, { snapshotDate: '2024-06-30' });

    const outcome = await getOutcome(db, { ticker: 'AAPL', windowDays: 30 });

    // High vol should produce higher threshold
    expect(outcome.thresholdUsed).toBeGreaterThan(0.03);  // > 3%
  });
});
```
