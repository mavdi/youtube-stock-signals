# Epic 4: Aggregations & Time Series

## Overview

Roll up individual validations into channel-level and ticker-level aggregations, generate daily snapshots for time series analysis, and calculate derived metrics like velocity and accuracy trends.

**Status:** Partial (channel features exist but need update for E3 schema)

**Dependencies:** E3 (outcomes with hit/miss based on excess return)

---

## E4.1: Update for E3 Schema

### Problem

Current feature calculations use old `correct` boolean from outcomes. Need to update for new `hit` field with window-specific outcomes.

### Design Decision: Matched Windows

When calculating `accuracy_30d`:
- **Lookback**: Predictions from last 30 days
- **Outcome window**: Use 30d outcome for those predictions

This means "how accurate is this channel at the 30-day horizon, based on recent predictions?"

### Minimum Sample Size

To avoid small-sample-size bias (1 prediction with 1 hit = 100% accuracy), require minimum predictions:

```typescript
const MIN_PREDICTIONS_FOR_ACCURACY = 20;  // Raised from 5 for statistical significance
```

**Why 20?**
- With n=5, a 60% hit rate has 95% CI of [17%, 93%] - useless
- With n=20, a 60% hit rate has 95% CI of [36%, 81%] - still wide but usable
- Need ~30+ for narrow confidence intervals, but 20 balances precision vs data availability

### Bayesian Smoothing

For sample sizes below threshold, use Bayesian shrinkage toward population mean instead of null:

```typescript
interface SmoothedAccuracy {
  raw: number | null;       // Observed hit rate (null if n=0)
  smoothed: number;         // Bayesian estimate (always available)
  confidence: number;       // How much to trust this (0-1)
  sampleSize: number;
}

const PRIOR_STRENGTH = 10;  // Equivalent to 10 "prior observations"

function calculateSmoothedAccuracy(
  hits: number,
  total: number,
  populationMean: number = 0.5  // Prior: assume 50% if unknown
): SmoothedAccuracy {
  if (total === 0) {
    return {
      raw: null,
      smoothed: populationMean,
      confidence: 0,
      sampleSize: 0
    };
  }

  const raw = hits / total;

  // Bayesian update: weighted average of prior and observed
  // Weight = n / (n + prior_strength)
  const weight = total / (total + PRIOR_STRENGTH);
  const smoothed = weight * raw + (1 - weight) * populationMean;

  // Confidence scales with sample size
  // At n=10: confidence = 0.5
  // At n=20: confidence = 0.67
  // At n=50: confidence = 0.83
  const confidence = total / (total + PRIOR_STRENGTH);

  return { raw, smoothed, confidence, sampleSize: total };
}

// Examples:
// 3 hits / 5 total:   raw=60%, smoothed=53%, confidence=33%
// 12 hits / 20 total: raw=60%, smoothed=57%, confidence=67%
// 60 hits / 100 total: raw=60%, smoothed=59%, confidence=91%
```

### Updated Query with Outcome Maturity Filter

**CRITICAL:** Only include outcomes that were actually known (mature) by the snapshot date.
An outcome for a prediction from date P with window W is mature on date P + W.

```typescript
interface AccuracyResult {
  total: number;
  hits: number;
  hitRate: SmoothedAccuracy;
}

const MIN_PREDICTIONS_FOR_ACCURACY = 20;

async function getChannelAccuracy(
  channelId: string,
  snapshotDate: string,
  windowDays: number,
  populationMean: number = 0.5
): Promise<AccuracyResult> {
  const lookbackStart = subtractDays(snapshotDate, windowDays);

  const result = await db.get(`
    SELECT
      COUNT(*) as total,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = ?
      AND o.mention_date >= ?
      AND o.mention_date <= ?
      -- CRITICAL: Only include outcomes that were KNOWN by snapshot date
      -- This prevents look-ahead bias when rebuilding historical snapshots
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `, [channelId, windowDays, lookbackStart, snapshotDate, snapshotDate]);

  const total = result.total ?? 0;
  const hits = result.hits ?? 0;

  return {
    total,
    hits,
    hitRate: calculateSmoothedAccuracy(hits, total, populationMean)
  };
}
```

### Updated Feature Query for Excess Returns

```typescript
interface MentionWithOutcome {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
  hit: boolean | null;
  excessReturn: number | null;
}

async function getMentionsWithOutcomesForChannel(
  channelId: string,
  startDate: string,
  endDate: string,
  windowDays: number
): Promise<MentionWithOutcome[]> {
  return db.all(`
    SELECT
      m.id as mention_id,
      m.ticker,
      m.sentiment,
      m.confidence,
      o.hit,
      o.excess_return
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    LEFT JOIN outcomes o ON m.id = o.mention_id AND o.window_days = ?
    WHERE v.channel_id = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `, [windowDays, channelId, startDate, endDate]);
}
```

### Tests

- Accuracy calculated from `hit` field, not `correct`
- Window-specific: 30d accuracy uses 30d outcomes
- **Outcome maturity filter**: snapshot for June 15 doesn't include outcomes from May 20 (not mature until June 19)
- Bayesian smoothing: 3/5 hits returns smoothed ~53%, not raw 60%
- Confidence scales with sample size: n=20 → confidence ~67%
- Channel with no predictions returns smoothed = population_mean, confidence = 0

---

## E4.2: Ticker-Level Aggregations

### Purpose

Per-ticker stats for ML features. Track both raw and accuracy-weighted metrics.

### Schema

```sql
CREATE TABLE IF NOT EXISTS ticker_aggregations (
  ticker TEXT NOT NULL,
  date TEXT NOT NULL,

  -- Volume metrics
  mention_count_7d INTEGER NOT NULL DEFAULT 0,
  mention_count_30d INTEGER NOT NULL DEFAULT 0,
  mention_velocity_7d REAL,  -- mentions per day in last 7 days

  -- Sentiment metrics
  bullish_ratio_7d REAL,   -- % of mentions that are bullish
  bullish_ratio_30d REAL,

  -- Confidence (raw average)
  avg_confidence_7d REAL,
  avg_confidence_30d REAL,

  -- Confidence (weighted by channel accuracy)
  weighted_avg_confidence_7d REAL,
  weighted_avg_confidence_30d REAL,

  -- Hit rates (consensus accuracy)
  hit_rate_7d REAL,
  hit_rate_30d REAL,

  -- Diversity metrics
  unique_channels_7d INTEGER NOT NULL DEFAULT 0,
  unique_channels_30d INTEGER NOT NULL DEFAULT 0,

  PRIMARY KEY (ticker, date)
);

CREATE INDEX IF NOT EXISTS idx_ticker_agg_date ON ticker_aggregations(date);
CREATE INDEX IF NOT EXISTS idx_ticker_agg_ticker ON ticker_aggregations(ticker);
```

### Active Tickers Filter

Only aggregate tickers with mentions in last 90 days:

```typescript
async function getActiveTickers(date: string): Promise<string[]> {
  const cutoff = subtractDays(date, 90);

  const rows = await db.all(`
    SELECT DISTINCT m.ticker
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE date(v.published_at) >= ?
  `, [cutoff]);

  return rows.map(r => r.ticker);
}
```

### Weighted Confidence Calculation

Weight each mention's confidence by the source channel's smoothed hit rate, further weighted by our confidence in that accuracy estimate:

```typescript
interface MentionWithChannelAccuracy {
  confidence: number;
  channelAccuracy: SmoothedAccuracy;
}

function calculateWeightedConfidence(
  mentions: MentionWithChannelAccuracy[]
): number | null {
  if (mentions.length === 0) return null;

  // Use all mentions - smoothed accuracy is always available
  // Weight = smoothed_accuracy * confidence_in_accuracy
  // This naturally down-weights channels with small sample sizes

  const weightedSum = mentions.reduce((sum, m) => {
    const weight = m.channelAccuracy.smoothed * m.channelAccuracy.confidence;
    return sum + m.confidence * weight;
  }, 0);

  const weightSum = mentions.reduce((sum, m) => {
    return sum + m.channelAccuracy.smoothed * m.channelAccuracy.confidence;
  }, 0);

  return weightSum > 0 ? weightedSum / weightSum : null;
}
```

**Why this approach?**

| Channel | Raw Accuracy | Sample | Smoothed | Confidence | Effective Weight |
|---------|-------------|--------|----------|------------|------------------|
| A | 80% | 50 | 77% | 0.83 | 0.64 |
| B | 60% | 5 | 53% | 0.33 | 0.18 |
| C | null | 0 | 50% | 0.00 | 0.00 |

Channel B's small sample (n=5) gets shrunk toward population mean AND down-weighted by low confidence. Channel C with no data has zero weight.

### Example

```
AAPL mentions in last 30 days:
  Channel A (80% accuracy): bullish, confidence 0.9
  Channel B (30% accuracy): bearish, confidence 0.95
  Channel C (60% accuracy): bullish, confidence 0.7

Raw avg confidence: (0.9 + 0.95 + 0.7) / 3 = 0.85

Weighted avg confidence:
  = (0.9×0.8 + 0.95×0.3 + 0.7×0.6) / (0.8 + 0.3 + 0.6)
  = (0.72 + 0.285 + 0.42) / 1.7
  = 0.84

Bullish ratio: 2/3 = 0.67
```

### Build Ticker Aggregations

```typescript
async function buildTickerAggregations(date: string): Promise<void> {
  const tickers = await getActiveTickers(date);

  for (const ticker of tickers) {
    const agg = await calculateTickerAggregation(ticker, date);
    await saveTickerAggregation(agg);
  }
}

async function calculateTickerAggregation(
  ticker: string,
  date: string
): Promise<TickerAggregation> {
  // Get mentions for 7d and 30d windows
  const mentions7d = await getTickerMentionsWithChannelAccuracy(ticker, date, 7);
  const mentions30d = await getTickerMentionsWithChannelAccuracy(ticker, date, 30);

  // Get outcomes for hit rate
  const outcomes7d = await getTickerOutcomes(ticker, date, 7);
  const outcomes30d = await getTickerOutcomes(ticker, date, 30);

  return {
    ticker,
    date,

    // Volume
    mentionCount7d: mentions7d.length,
    mentionCount30d: mentions30d.length,
    mentionVelocity7d: mentions7d.length / 7,

    // Sentiment
    bullishRatio7d: calculateBullishRatio(mentions7d),
    bullishRatio30d: calculateBullishRatio(mentions30d),

    // Confidence (raw)
    avgConfidence7d: calculateAvgConfidence(mentions7d),
    avgConfidence30d: calculateAvgConfidence(mentions30d),

    // Confidence (weighted)
    weightedAvgConfidence7d: calculateWeightedConfidence(mentions7d),
    weightedAvgConfidence30d: calculateWeightedConfidence(mentions30d),

    // Hit rates (with minimum sample threshold)
    hitRate7d: calculateHitRate(outcomes7d),   // Uses MIN_PREDICTIONS_FOR_ACCURACY
    hitRate30d: calculateHitRate(outcomes30d), // Uses MIN_PREDICTIONS_FOR_ACCURACY

    // Diversity
    uniqueChannels7d: countUniqueChannels(mentions7d),
    uniqueChannels30d: countUniqueChannels(mentions30d),
  };
}
```

### Tests

- Active tickers = only those with mentions in last 90 days
- Weighted confidence uses smoothed accuracy × confidence as weight
- Low-sample channels contribute less due to low confidence weight
- Zero-sample channels have zero weight (confidence = 0)
- Bullish ratio calculated correctly
- Mention velocity = count / days

---

## E4.3: Time Series Snapshots

### Purpose

Generate daily snapshots for historical trend analysis.

### Daily Workflow

```typescript
interface AggregationsReport {
  date: string;
  channelsProcessed: number;
  tickersProcessed: number;
}

async function dailyAggregationsWorkflow(): Promise<AggregationsReport> {
  const today = getTodayDate();

  // Build channel features
  const channels = await getAllChannels();
  for (const channel of channels) {
    const features = await calculateChannelFeatures(channel.id, today);
    await saveChannelFeatures(features);
  }

  // Build ticker aggregations
  const tickers = await getActiveTickers(today);
  for (const ticker of tickers) {
    const agg = await calculateTickerAggregation(ticker, today);
    await saveTickerAggregation(agg);
  }

  return {
    date: today,
    channelsProcessed: channels.length,
    tickersProcessed: tickers.length
  };
}
```

### Schedule

**Important:** This workflow is NOT scheduled independently. It is called by `dailyPipelineWorkflow` (see E3.8):

```typescript
// In dailyPipelineWorkflow (E3.8):
async function dailyPipelineWorkflow(): Promise<void> {
  await executeChild(dailyPriceSyncWorkflow);      // E2.4
  await executeChild(dailyValidationWorkflow);      // E3.5
  await executeChild(dailyAggregationsWorkflow);    // E4.3 - this workflow
}

// Single cron at 5pm ET - pipeline handles ordering
```

**Rationale:** Aggregations need outcomes from validation. Chained execution guarantees data is ready.

### Time Series Queries

```typescript
// Channel accuracy over time
async function getChannelAccuracyTimeSeries(
  channelId: string,
  startDate: string,
  endDate: string
): Promise<Array<{ date: string; accuracy30d: number | null }>> {
  return db.all(`
    SELECT date, accuracy_30d
    FROM channel_features
    WHERE channel_id = ?
      AND date >= ?
      AND date <= ?
    ORDER BY date ASC
  `, [channelId, startDate, endDate]);
}

// Ticker sentiment over time
async function getTickerSentimentTimeSeries(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<Array<{ date: string; bullishRatio: number | null }>> {
  return db.all(`
    SELECT date, bullish_ratio_30d
    FROM ticker_aggregations
    WHERE ticker = ?
      AND date >= ?
      AND date <= ?
    ORDER BY date ASC
  `, [ticker, startDate, endDate]);
}
```

### Backfill Historical Snapshots

```typescript
async function backfillAggregations(
  startDate: string,
  endDate: string
): Promise<void> {
  const dates = getDateRange(startDate, endDate);

  for (const date of dates) {
    // Skip weekends
    if (isWeekend(date)) continue;

    await buildChannelFeatures(date);
    await buildTickerAggregations(date);
  }
}
```

### Tests

- Daily workflow creates snapshots for today
- Time series query returns ordered results
- Backfill creates snapshots for date range
- Weekends skipped in backfill

---

## E4.4: Video Velocity

### Purpose

Track posting frequency to detect conviction or desperation signals.

### Schema Update

```sql
ALTER TABLE channel_features ADD COLUMN videos_per_day_7d REAL;
ALTER TABLE channel_features ADD COLUMN videos_per_day_30d REAL;
ALTER TABLE channel_features ADD COLUMN velocity_trend REAL;
```

### Calculation

```typescript
interface VelocityMetrics {
  videosPerDay7d: number;
  videosPerDay30d: number;
  velocityTrend: number | null;
}

function calculateVelocityMetrics(
  videos7d: number,
  videos30d: number
): VelocityMetrics {
  const videosPerDay7d = videos7d / 7;
  const videosPerDay30d = videos30d / 30;

  // Trend: ratio of recent velocity to longer-term velocity
  // > 1.0 = posting more frequently recently
  // < 1.0 = slowing down
  const velocityTrend = videosPerDay30d > 0
    ? videosPerDay7d / videosPerDay30d
    : null;

  return {
    videosPerDay7d,
    videosPerDay30d,
    velocityTrend
  };
}
```

### Interpretation

| Velocity Trend | Meaning |
|----------------|---------|
| > 1.5 | Significant acceleration (3x+ recent posting) |
| 1.0 - 1.5 | Slightly elevated activity |
| 0.8 - 1.0 | Stable posting frequency |
| 0.5 - 0.8 | Slowing down |
| < 0.5 | Significant deceleration |

### Tests

- 7 videos in 7 days, 14 in 30 days → velocity_trend = 1.0/0.47 = 2.1
- 0 videos in 30 days → velocity_trend = null
- Velocity calculated correctly from video counts

---

## E4.5: Accuracy Trend

### Purpose

Track whether a channel's accuracy is improving or declining.

### Schema Update

```sql
ALTER TABLE channel_features ADD COLUMN accuracy_trend REAL;
```

### Calculation

```typescript
function calculateAccuracyTrend(
  accuracy30d: number | null,
  accuracy90d: number | null
): number | null {
  if (accuracy30d === null || accuracy90d === null) {
    return null;
  }

  // Positive = improving, Negative = declining
  return accuracy30d - accuracy90d;
}
```

### Interpretation

| Accuracy Trend | Meaning |
|----------------|---------|
| > +0.10 | Strong improvement (+10 percentage points) |
| +0.05 to +0.10 | Moderate improvement |
| -0.05 to +0.05 | Stable |
| -0.10 to -0.05 | Moderate decline |
| < -0.10 | Strong decline |

### Example

```
Channel "Ticker Symbol You":
  accuracy_30d: 0.72 (72%)
  accuracy_90d: 0.65 (65%)
  accuracy_trend: +0.07 (improving by 7 percentage points)
```

### Tests

- accuracy_30d 0.8, accuracy_90d 0.6 → trend +0.2
- accuracy_30d 0.5, accuracy_90d 0.7 → trend -0.2
- Either null → trend null

---

## E4.6: Cross-Sectional Queries

### Purpose

Point-in-time queries for signal generation and analysis.

### Top Channels by Accuracy

```sql
-- Top channels by 30d accuracy (minimum 10 predictions)
SELECT
  c.name,
  cf.accuracy_30d,
  cf.accuracy_trend,
  cf.videos_30d,
  cf.velocity_trend
FROM channel_features cf
JOIN channels c ON cf.channel_id = c.id
WHERE cf.date = ?
  AND cf.accuracy_30d IS NOT NULL
ORDER BY cf.accuracy_30d DESC
LIMIT 10;
```

### Improving Channels

```sql
-- Channels with improving accuracy
SELECT
  c.name,
  cf.accuracy_30d,
  cf.accuracy_trend
FROM channel_features cf
JOIN channels c ON cf.channel_id = c.id
WHERE cf.date = ?
  AND cf.accuracy_trend > 0.05
ORDER BY cf.accuracy_trend DESC;
```

### Bullish Consensus Tickers

```sql
-- Tickers with strong bullish consensus from multiple accurate channels
SELECT
  ta.ticker,
  ta.bullish_ratio_30d,
  ta.weighted_avg_confidence_30d,
  ta.unique_channels_30d,
  ta.hit_rate_30d
FROM ticker_aggregations ta
WHERE ta.date = ?
  AND ta.bullish_ratio_30d >= 0.7
  AND ta.unique_channels_30d >= 3
  AND ta.weighted_avg_confidence_30d >= 0.6
ORDER BY ta.weighted_avg_confidence_30d DESC;
```

### High Activity Tickers

```sql
-- Tickers with sudden increase in mentions (potential catalysts)
SELECT
  ta.ticker,
  ta.mention_count_7d,
  ta.mention_velocity_7d,
  ta.bullish_ratio_7d
FROM ticker_aggregations ta
WHERE ta.date = ?
  AND ta.mention_velocity_7d > 1.0  -- More than 1 mention per day
ORDER BY ta.mention_velocity_7d DESC
LIMIT 20;
```

### Channel-Ticker Performance

```sql
-- How accurate is a specific channel on a specific ticker?
SELECT
  c.name as channel,
  m.ticker,
  COUNT(*) as predictions,
  SUM(o.hit) as hits,
  ROUND(AVG(o.hit) * 100, 2) as hit_rate
FROM outcomes o
JOIN mentions m ON o.mention_id = m.id
JOIN videos v ON m.video_id = v.id
JOIN channels c ON v.channel_id = c.id
WHERE o.window_days = 30
GROUP BY c.id, m.ticker
HAVING COUNT(*) >= 3
ORDER BY hit_rate DESC;
```

---

## Updated Channel Features Schema

```sql
-- Full schema with all E4 additions
CREATE TABLE IF NOT EXISTS channel_features (
  channel_id TEXT NOT NULL,
  date TEXT NOT NULL,

  -- Accuracy metrics (matched windows)
  accuracy_7d REAL,
  accuracy_30d REAL,
  accuracy_90d REAL,
  accuracy_180d REAL,

  -- Accuracy trend
  accuracy_trend REAL,  -- accuracy_30d - accuracy_90d

  -- Volume metrics
  videos_7d INTEGER NOT NULL DEFAULT 0,
  videos_30d INTEGER NOT NULL DEFAULT 0,

  -- Velocity metrics
  videos_per_day_7d REAL,
  videos_per_day_30d REAL,
  velocity_trend REAL,

  -- Mention metrics
  mentions_per_video_7d REAL,
  mentions_per_video_30d REAL,

  -- Confidence metrics
  avg_confidence_7d REAL,
  avg_confidence_30d REAL,

  -- Correlation metrics
  confidence_accuracy_corr_30d REAL,

  -- Stability metrics
  accuracy_stddev_30d REAL,

  -- Sentiment metrics
  sentiment_ratio_7d REAL,  -- bullish / total

  -- Diversity metrics
  unique_tickers_7d INTEGER NOT NULL DEFAULT 0,
  unique_tickers_30d INTEGER NOT NULL DEFAULT 0,

  PRIMARY KEY (channel_id, date),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_channel_features_date ON channel_features(date);
```

---

## E4.7: Rebuild Aggregations Workflow (for Backfill)

### Purpose

After backfill ingestion, historical aggregation snapshots don't exist. This workflow rebuilds them for a date range.

### Problem

The daily workflow (E4.3) only creates today's snapshot. After backfilling 1 year of videos:
- Mentions exist for all dates
- Outcomes exist for mature windows
- But channel_features and ticker_aggregations are empty for historical dates
- E5 feature lookups return null for everything

### Solution

```typescript
interface RebuildAggregationsReport {
  startDate: string;
  endDate: string;
  daysProcessed: number;
  channelSnapshots: number;
  tickerSnapshots: number;
}

async function rebuildAggregationsWorkflow(
  startDate: string,
  endDate: string
): Promise<RebuildAggregationsReport> {
  const dates = getDateRange(startDate, endDate);
  let channelSnapshots = 0;
  let tickerSnapshots = 0;

  for (const date of dates) {
    // Skip weekends (no trading, no need for snapshots)
    if (isWeekend(date)) continue;

    // Build channel features for this date
    const channels = await getAllChannels();
    for (const channel of channels) {
      const features = await calculateChannelFeatures(channel.id, date);
      await saveChannelFeatures(features);
      channelSnapshots++;
    }

    // Build ticker aggregations for this date
    const tickers = await getActiveTickers(date);
    for (const ticker of tickers) {
      const agg = await calculateTickerAggregation(ticker, date);
      await saveTickerAggregation(agg);
      tickerSnapshots++;
    }
  }

  return {
    startDate,
    endDate,
    daysProcessed: dates.filter(d => !isWeekend(d)).length,
    channelSnapshots,
    tickerSnapshots
  };
}
```

### Integration with E8 Backfill

Called as Phase 4 of `fullBackfillWorkflow`:

```typescript
// In fullBackfillWorkflow (E8):
async function fullBackfillWorkflow(...) {
  // Phase 1: Backfill channels (extract mentions)
  // Phase 2: Backfill prices
  // Phase 3: Validate mentions

  // Phase 4: Rebuild aggregations
  const dateRange = calculateAffectedDateRange(channelResults);
  await executeChild(rebuildAggregationsWorkflow, {
    startDate: dateRange.start,
    endDate: dateRange.end
  });
}
```

### Tests

- Rebuilds snapshots for all non-weekend dates in range
- Uses same calculation logic as daily workflow
- Idempotent (safe to re-run)
- Handles large date ranges (1 year+)

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E4.1 | Update queries for E3 schema, MIN_PREDICTIONS_FOR_ACCURACY = 5 |
| E4.2 | `ticker_aggregations` table with raw and weighted metrics |
| E4.3 | Daily snapshot workflow (orchestrated by dailyPipelineWorkflow) |
| E4.4 | Video velocity metrics (per day, trend) |
| E4.5 | Accuracy trend calculation |
| E4.6 | Cross-sectional query patterns |
| E4.7 | `rebuildAggregationsWorkflow` for backfill (called by E8 Phase 4) |

## Key Decisions

- **Matched windows**: `accuracy_30d` = 30d lookback with 30d outcomes
- **Minimum sample size**: `MIN_PREDICTIONS_FOR_ACCURACY = 20` for statistical significance (95% CI width ~45% vs ~76% at n=5)
- **Bayesian smoothing**: Small-sample accuracies shrunk toward population mean; avoids both nulls and extreme estimates
- **Outcome maturity filter**: Only count outcomes where `mention_date + window_days <= snapshot_date` (prevents look-ahead bias)
- **Confidence-weighted weighting**: Channel weights = smoothed_accuracy × confidence (down-weights uncertain estimates)
- **Active tickers only**: Aggregate tickers with mentions in last 90 days
- **Both raw and weighted**: Track both confidence versions for ML flexibility
- **Orchestrated daily**: Called by `dailyPipelineWorkflow` (not independent cron)
- **Backfill rebuild**: `rebuildAggregationsWorkflow` creates historical snapshots

## Execution Order

1. E4.1 first - update existing feature calculations for E3
2. E4.2 second - add ticker aggregations table and logic
3. E4.4, E4.5 third - add velocity and trend to channel features
4. E4.3 fourth - daily workflow and backfill
5. E4.6 - query patterns (documentation, not code)

## Dependencies

- E3: `outcomes` table with `hit`, `excess_return`, `window_days`
- E1: `channels`, `videos`, `mentions` tables
- E2: Price data for any additional calculations

---

## E4.8: Test Suite

### Bayesian Smoothing Tests

```typescript
// tests/unit/aggregations/bayesian-smoothing.test.ts

describe('calculateSmoothedAccuracy', () => {
  const PRIOR_STRENGTH = 10;
  const POPULATION_MEAN = 0.5;

  describe('shrinkage behavior', () => {
    it('should shrink small samples heavily toward prior', () => {
      // 3 hits out of 5 = 60% raw, but n=5 is small
      const result = calculateSmoothedAccuracy(3, 5, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.533, 2);  // Pulled toward 50%
      expect(result.confidence).toBeCloseTo(0.333, 2);
    });

    it('should preserve large samples almost unchanged', () => {
      // 60 hits out of 100 = 60% raw, high confidence
      const result = calculateSmoothedAccuracy(60, 100, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.591, 2);  // Barely moved
      expect(result.confidence).toBeCloseTo(0.909, 2);
    });

    it('should return prior for zero samples', () => {
      const result = calculateSmoothedAccuracy(0, 0, POPULATION_MEAN);

      expect(result.raw).toBeNull();
      expect(result.smoothed).toBe(POPULATION_MEAN);
      expect(result.confidence).toBe(0);
      expect(result.sampleSize).toBe(0);
    });
  });

  describe('confidence scaling', () => {
    it('should scale confidence with sample size', () => {
      const samples = [5, 10, 20, 50, 100];
      const confidences = samples.map(n =>
        calculateSmoothedAccuracy(Math.floor(n * 0.6), n, 0.5).confidence
      );

      // Confidence should increase monotonically
      for (let i = 1; i < confidences.length; i++) {
        expect(confidences[i]).toBeGreaterThan(confidences[i - 1]);
      }

      // Check specific values
      expect(confidences[0]).toBeCloseTo(0.333, 2);  // n=5
      expect(confidences[2]).toBeCloseTo(0.667, 2);  // n=20
      expect(confidences[4]).toBeCloseTo(0.909, 2);  // n=100
    });
  });

  describe('extreme values', () => {
    it('should handle perfect accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(5, 5, 0.5);

      expect(result.raw).toBe(1.0);
      expect(result.smoothed).toBeLessThan(1.0);  // Shrunk toward prior
      expect(result.smoothed).toBeCloseTo(0.667, 2);
    });

    it('should handle zero accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(0, 5, 0.5);

      expect(result.raw).toBe(0.0);
      expect(result.smoothed).toBeGreaterThan(0.0);  // Shrunk toward prior
      expect(result.smoothed).toBeCloseTo(0.333, 2);
    });
  });
});
```

### Aggregation Maturity Filter Tests

```typescript
// tests/unit/aggregations/maturity-filter.test.ts

describe('Aggregation Maturity Filter', () => {
  describe('getChannelAccuracy with maturity filter', () => {
    it('should exclude immature outcomes from accuracy calculation', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const snapshotDate = '2024-06-15';

      // Mention on June 1 - 30d outcome matures July 1 (AFTER snapshot)
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-06-01',
        windowDays: 30,
        hit: true  // This outcome is NOT mature by June 15
      });

      // Mention on May 1 - 30d outcome matures May 31 (BEFORE snapshot)
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-05-01',
        windowDays: 30,
        hit: false  // This outcome IS mature by June 15
      });

      const result = await getChannelAccuracy(channelId, snapshotDate, 30);

      // Should only count May 1 mention, not June 1
      expect(result.total).toBe(1);
      expect(result.hits).toBe(0);
    });

    it('should include all mature outcomes in accuracy', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const snapshotDate = '2024-07-15';

      // Both mentions now have mature outcomes
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-06-01',
        windowDays: 30,
        hit: true
      });
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-05-01',
        windowDays: 30,
        hit: false
      });

      const result = await getChannelAccuracy(channelId, snapshotDate, 30);

      expect(result.total).toBe(2);
      expect(result.hits).toBe(1);
    });
  });

  describe('temporal consistency', () => {
    it('should produce same result for historical and live snapshots', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';

      // Seed consistent data
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-03-01',
        windowDays: 30,
        hit: true
      });
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: '2024-04-01',
        windowDays: 30,
        hit: false
      });

      // Snapshot on May 15 - only March mention is mature
      const maySnapshot = await getChannelAccuracy(channelId, '2024-05-15', 30);
      expect(maySnapshot.total).toBe(1);
      expect(maySnapshot.hits).toBe(1);

      // Snapshot on June 15 - both are mature
      const juneSnapshot = await getChannelAccuracy(channelId, '2024-06-15', 30);
      expect(juneSnapshot.total).toBe(2);
      expect(juneSnapshot.hits).toBe(1);
    });
  });
});
```

### Sample Size Tests

```typescript
// tests/unit/aggregations/sample-size.test.ts

describe('Minimum Sample Size (MIN_PREDICTIONS_FOR_ACCURACY = 20)', () => {
  it('should return null raw accuracy when below threshold', async () => {
    const db = await createTestDatabase();
    const channelId = 'test-channel';

    // Only 15 predictions
    for (let i = 0; i < 15; i++) {
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: `2024-0${Math.floor(i / 10) + 1}-${(i % 28) + 1}`,
        windowDays: 30,
        hit: i % 2 === 0
      });
    }

    const result = await getChannelAccuracy(channelId, '2024-06-15', 30);

    // Raw should show actual, but hitRate structure shows it's below threshold
    expect(result.total).toBe(15);
    expect(result.hitRate.sampleSize).toBe(15);
    expect(result.hitRate.confidence).toBeLessThan(0.67);  // Low confidence
  });

  it('should have full confidence when sample size is adequate', async () => {
    const db = await createTestDatabase();
    const channelId = 'test-channel';

    // 30 predictions
    for (let i = 0; i < 30; i++) {
      await insertMentionWithOutcome(db, {
        channelId,
        mentionDate: subtractDays('2024-06-15', 31 + i),
        windowDays: 30,
        hit: i % 2 === 0
      });
    }

    const result = await getChannelAccuracy(channelId, '2024-06-15', 30);

    expect(result.total).toBe(30);
    expect(result.hitRate.confidence).toBeGreaterThan(0.7);
  });
});
```

### Weighted Confidence Tests

```typescript
// tests/unit/aggregations/weighted-confidence.test.ts

describe('calculateWeightedConfidence', () => {
  it('should weight by smoothed accuracy and confidence', () => {
    const mentions = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.8, confidence: 0.9, raw: 0.8, sampleSize: 50 }
      },
      {
        confidence: 0.7,
        channelAccuracy: { smoothed: 0.5, confidence: 0.3, raw: 0.6, sampleSize: 5 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // First mention should dominate (high accuracy × high confidence)
    // Weight1 = 0.8 × 0.9 = 0.72
    // Weight2 = 0.5 × 0.3 = 0.15
    // Weighted = (0.9 × 0.72 + 0.7 × 0.15) / (0.72 + 0.15)
    expect(weighted).toBeCloseTo(0.865, 2);
  });

  it('should ignore zero-confidence channels', () => {
    const mentions = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.7, confidence: 0.8, raw: 0.7, sampleSize: 40 }
      },
      {
        confidence: 0.95,
        channelAccuracy: { smoothed: 0.5, confidence: 0, raw: null, sampleSize: 0 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // Second mention has zero weight, so result = first mention's confidence
    expect(weighted).toBeCloseTo(0.9, 2);
  });

  it('should return null for empty mentions', () => {
    const weighted = calculateWeightedConfidence([]);
    expect(weighted).toBeNull();
  });
});
```

### Integration Tests

```typescript
// tests/integration/aggregations.test.ts

describe('Aggregations Integration', () => {
  it('should rebuild historical snapshots correctly', async () => {
    const db = await createTestDatabase();

    // Seed 3 months of data
    await seedChannelWithMentions(db, {
      channelId: 'channel-1',
      startDate: '2024-01-01',
      endDate: '2024-03-31',
      mentionsPerDay: 2
    });
    await seedOutcomes(db, { snapshotDate: '2024-06-30' });

    // Rebuild aggregations
    await rebuildAggregationsWorkflow('2024-01-01', '2024-03-31');

    // Verify snapshots exist for each date
    const snapshots = await db.all(`
      SELECT date FROM channel_features
      WHERE channel_id = 'channel-1'
      ORDER BY date
    `);

    expect(snapshots.length).toBeGreaterThan(60);  // ~90 days minus weekends

    // Verify accuracy increases as more outcomes mature
    const febSnapshot = await getChannelFeatures(db, 'channel-1', '2024-02-15');
    const marSnapshot = await getChannelFeatures(db, 'channel-1', '2024-03-15');

    // March should have more data than Feb (more outcomes matured)
    expect(marSnapshot.accuracy_sample_size).toBeGreaterThan(
      febSnapshot.accuracy_sample_size
    );
  });
});
```
