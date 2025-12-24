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

### Updated Query

```typescript
interface AccuracyResult {
  total: number;
  hits: number;
  hitRate: number | null;
}

async function getChannelAccuracy(
  channelId: string,
  date: string,
  windowDays: number
): Promise<AccuracyResult> {
  const startDate = subtractDays(date, windowDays);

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
  `, [channelId, windowDays, startDate, date]);

  return {
    total: result.total ?? 0,
    hits: result.hits ?? 0,
    hitRate: result.total > 0 ? result.hits / result.total : null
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
- Null handling when no outcomes exist
- Channel with no predictions returns null accuracy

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

Weight each mention's confidence by the source channel's hit rate:

```typescript
interface MentionWithChannelAccuracy {
  confidence: number;
  channelHitRate: number | null;
}

function calculateWeightedConfidence(
  mentions: MentionWithChannelAccuracy[]
): number | null {
  if (mentions.length === 0) return null;

  // Filter to mentions from channels with accuracy data
  const withAccuracy = mentions.filter(m =>
    m.channelHitRate !== null && m.channelHitRate > 0
  );

  if (withAccuracy.length === 0) return null;

  const weightedSum = withAccuracy.reduce(
    (sum, m) => sum + m.confidence * m.channelHitRate,
    0
  );
  const weightSum = withAccuracy.reduce(
    (sum, m) => sum + m.channelHitRate,
    0
  );

  return weightSum > 0 ? weightedSum / weightSum : null;
}
```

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

    // Hit rates
    hitRate7d: calculateHitRate(outcomes7d),
    hitRate30d: calculateHitRate(outcomes30d),

    // Diversity
    uniqueChannels7d: countUniqueChannels(mentions7d),
    uniqueChannels30d: countUniqueChannels(mentions30d),
  };
}
```

### Tests

- Active tickers = only those with mentions in last 90 days
- Weighted confidence weighs by channel hit rate
- Zero-accuracy channels excluded from weighted calculation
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

Run daily after validation workflow:

```typescript
// Run at 7pm ET (00:00 UTC next day) on weekdays
// After: 5pm price sync, 6pm validation
const schedule = {
  spec: {
    cronExpressions: ['0 0 * * 2-6']  // Tue-Sat 00:00 UTC = Mon-Fri 7pm ET
  }
};
```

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

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E4.1 | Update queries for E3 schema (use `hit` from `outcomes`) |
| E4.2 | `ticker_aggregations` table with raw and weighted metrics |
| E4.3 | Daily snapshot workflow, time series queries, backfill |
| E4.4 | Video velocity metrics (per day, trend) |
| E4.5 | Accuracy trend calculation |
| E4.6 | Cross-sectional query patterns |

## Key Decisions

- **Matched windows**: `accuracy_30d` = 30d lookback with 30d outcomes
- **Active tickers only**: Aggregate tickers with mentions in last 90 days
- **Both raw and weighted**: Track both confidence versions for ML flexibility
- **Daily snapshots**: Run after validation workflow (7pm ET)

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
