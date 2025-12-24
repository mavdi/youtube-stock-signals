# Epic 5: Feature Engineering

## Overview

Transform aggregations into ML-ready feature vectors for each prediction, with proper handling of look-ahead bias and support for multiple prediction targets.

**Status:** Not started

**Dependencies:** E4 (channel_features, ticker_aggregations tables)

---

## E5.1: Feature Schema Design

### Key Constraint: No Look-Ahead Bias

Features must only use data available *before* the prediction date. When looking up channel or ticker features, use the snapshot from the day before the mention.

### Target Flexibility

Store all possible targets (7d, 30d, 90d, 180d hit) so we can train multiple models from the same feature store.

### Schema

```sql
CREATE TABLE IF NOT EXISTS prediction_features (
  mention_id INTEGER PRIMARY KEY,
  ticker TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  mention_date TEXT NOT NULL,

  -- Targets (populated as outcomes mature)
  hit_7d INTEGER,    -- 1 = hit, 0 = miss, NULL = not yet mature
  hit_30d INTEGER,
  hit_90d INTEGER,
  hit_180d INTEGER,

  -- Channel features (as of mention_date - 1 day)
  channel_accuracy_7d REAL,
  channel_accuracy_30d REAL,
  channel_accuracy_90d REAL,
  channel_accuracy_trend REAL,
  channel_velocity_trend REAL,
  channel_avg_confidence_30d REAL,
  channel_videos_30d INTEGER,
  channel_unique_tickers_30d INTEGER,

  -- Ticker features (as of mention_date - 1 day)
  ticker_bullish_ratio_30d REAL,
  ticker_mention_velocity_7d REAL,
  ticker_weighted_confidence_30d REAL,
  ticker_hit_rate_30d REAL,
  ticker_unique_channels_30d INTEGER,

  -- Mention-specific features
  mention_confidence REAL NOT NULL,
  mention_sentiment TEXT NOT NULL,  -- 'bullish' or 'bearish'

  -- Cross features (this channel on this ticker)
  channel_ticker_hit_rate REAL,
  channel_ticker_count INTEGER,

  -- Temporal features
  day_of_week INTEGER,       -- 0=Sunday, 6=Saturday
  is_monday INTEGER,         -- 1/0
  is_friday INTEGER,         -- 1/0
  day_of_month INTEGER,      -- 1-31
  is_month_end INTEGER,      -- 1/0 (last 3 days)
  is_month_start INTEGER,    -- 1/0 (first 3 days)

  -- Market context features
  spy_return_7d REAL,        -- SPY return in 7 days prior
  vxx_close REAL,            -- VXX close on day before mention

  -- Metadata
  features_built_at TEXT NOT NULL,

  FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pred_features_date ON prediction_features(mention_date);
CREATE INDEX IF NOT EXISTS idx_pred_features_ticker ON prediction_features(ticker);
CREATE INDEX IF NOT EXISTS idx_pred_features_channel ON prediction_features(channel_id);
CREATE INDEX IF NOT EXISTS idx_pred_features_hit30d ON prediction_features(hit_30d);
```

### TypeScript Interface

```typescript
export interface PredictionFeatures {
  mentionId: number;
  ticker: string;
  channelId: string;
  mentionDate: string;

  // Targets
  hit7d: boolean | null;
  hit30d: boolean | null;
  hit90d: boolean | null;
  hit180d: boolean | null;

  // Channel features
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;

  // Ticker features
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;

  // Mention features
  mentionConfidence: number;
  mentionSentiment: 'bullish' | 'bearish';

  // Cross features
  channelTickerHitRate: number | null;
  channelTickerCount: number;

  // Temporal features
  dayOfWeek: number;
  isMonday: boolean;
  isFriday: boolean;
  dayOfMonth: number;
  isMonthEnd: boolean;
  isMonthStart: boolean;

  // Market context
  spyReturn7d: number | null;
  vxxClose: number | null;

  // Metadata
  featuresBuiltAt: string;
}
```

### Tests

- Schema created with all columns
- Features stored and retrievable
- Targets can be null (for immature outcomes)
- Foreign key enforced

---

## E5.2: Channel Features

### Purpose

Look up channel performance metrics as of the day *before* the prediction.

### Implementation

```typescript
interface ChannelPredictionFeatures {
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;
}

async function getChannelFeaturesForPrediction(
  channelId: string,
  mentionDate: string
): Promise<ChannelPredictionFeatures | null> {
  // Look up features from day BEFORE mention (no look-ahead)
  const lookupDate = subtractDays(mentionDate, 1);

  // Find closest available snapshot (might not have exact date)
  const row = await db.get(`
    SELECT
      accuracy_7d,
      accuracy_30d,
      accuracy_90d,
      accuracy_trend,
      velocity_trend,
      avg_confidence_30d,
      videos_30d,
      unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ?
      AND date <= ?
    ORDER BY date DESC
    LIMIT 1
  `, [channelId, lookupDate]);

  if (!row) return null;

  return {
    channelAccuracy7d: row.accuracy_7d,
    channelAccuracy30d: row.accuracy_30d,
    channelAccuracy90d: row.accuracy_90d,
    channelAccuracyTrend: row.accuracy_trend,
    channelVelocityTrend: row.velocity_trend,
    channelAvgConfidence30d: row.avg_confidence_30d,
    channelVideos30d: row.videos_30d,
    channelUniqueTickers30d: row.unique_tickers_30d,
  };
}
```

### Tests

- Uses snapshot from day before mention
- Falls back to most recent available if exact date missing
- Returns null if no snapshots exist before mention
- No look-ahead: snapshot date < mention date

---

## E5.3: Ticker Features

### Purpose

Look up ticker aggregations as of the day *before* the prediction.

### Implementation

```typescript
interface TickerPredictionFeatures {
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;
}

async function getTickerFeaturesForPrediction(
  ticker: string,
  mentionDate: string
): Promise<TickerPredictionFeatures | null> {
  const lookupDate = subtractDays(mentionDate, 1);

  const row = await db.get(`
    SELECT
      bullish_ratio_30d,
      mention_velocity_7d,
      weighted_avg_confidence_30d,
      hit_rate_30d,
      unique_channels_30d
    FROM ticker_aggregations
    WHERE ticker = ?
      AND date <= ?
    ORDER BY date DESC
    LIMIT 1
  `, [ticker, lookupDate]);

  if (!row) return null;

  return {
    tickerBullishRatio30d: row.bullish_ratio_30d,
    tickerMentionVelocity7d: row.mention_velocity_7d,
    tickerWeightedConfidence30d: row.weighted_avg_confidence_30d,
    tickerHitRate30d: row.hit_rate_30d,
    tickerUniqueChannels30d: row.unique_channels_30d,
  };
}
```

### Tests

- Uses snapshot from day before mention
- Falls back to most recent available
- Returns null for new/unknown tickers
- No look-ahead bias

---

## E5.4: Cross Features

### Purpose

Capture channel-specific accuracy on specific tickers. Some channels may be better at certain sectors or stocks.

### Implementation

```typescript
interface ChannelTickerFeatures {
  channelTickerHitRate: number | null;
  channelTickerCount: number;
}

async function getChannelTickerFeatures(
  channelId: string,
  ticker: string,
  beforeDate: string
): Promise<ChannelTickerFeatures> {
  const result = await db.get(`
    SELECT
      COUNT(*) as count,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND m.ticker = ?
      AND o.window_days = 30
      AND o.mention_date < ?
  `, [channelId, ticker, beforeDate]);

  return {
    channelTickerHitRate: result.count > 0
      ? result.hits / result.count
      : null,
    channelTickerCount: result.count ?? 0,
  };
}
```

### Interpretation

- `channelTickerHitRate`: How accurate is this channel on this specific ticker?
- `channelTickerCount`: How many times has this channel mentioned this ticker?

Both are useful: rate shows accuracy, count shows reliability of that rate.

### Tests

- Rate calculated correctly from historical outcomes
- Count includes all mentions before date
- Rate null when count is 0
- Only uses outcomes before mention date

---

## E5.5: Temporal Features

### Purpose

Capture time-based patterns that might affect prediction accuracy.

### Implementation

```typescript
interface TemporalFeatures {
  dayOfWeek: number;       // 0=Sunday, 6=Saturday
  isMonday: boolean;       // Monday effect (weekend news)
  isFriday: boolean;       // Friday effect (pre-weekend)
  dayOfMonth: number;      // 1-31
  isMonthEnd: boolean;     // Last 3 days of month
  isMonthStart: boolean;   // First 3 days of month
}

function getTemporalFeatures(mentionDate: string): TemporalFeatures {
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

### Potential Patterns

| Feature | Hypothesis |
|---------|------------|
| Monday | Weekend news digested, potential overreaction |
| Friday | Pre-weekend positioning, lighter volume |
| Month End | Window dressing, rebalancing |
| Month Start | Fresh capital inflows |

### Tests

- Correct day of week calculation
- Month end detection works across months
- Handles leap years
- UTC-based to avoid timezone issues

---

## E5.6: Market Context Features

### Purpose

Capture market conditions at time of prediction. Market regime may affect prediction accuracy.

### Implementation

```typescript
interface MarketContextFeatures {
  spyReturn7d: number | null;   // Market momentum
  vxxClose: number | null;       // Volatility level
}

async function getMarketContextFeatures(
  mentionDate: string
): Promise<MarketContextFeatures> {
  const lookupDate = subtractDays(mentionDate, 1);
  const lookback7d = subtractDays(mentionDate, 8);

  // SPY momentum: 7-day return prior to prediction
  const spyPrior = await getPriceAt('SPY', lookback7d);
  const spyCurrent = await getPriceAt('SPY', lookupDate);

  const spyReturn7d = (spyPrior && spyCurrent)
    ? (spyCurrent.price - spyPrior.price) / spyPrior.price
    : null;

  // VXX level: volatility proxy
  const vxx = await getPriceAt('VXX', lookupDate);

  return {
    spyReturn7d,
    vxxClose: vxx?.price ?? null,
  };
}
```

### Interpretation

| Feature | High Value | Low Value |
|---------|------------|-----------|
| spyReturn7d | Market rallying (bullish bias) | Market falling (bearish bias) |
| vxxClose | High volatility (uncertainty) | Low volatility (complacency) |

### Tests

- SPY return calculated correctly
- Handles missing price data gracefully
- Uses day before mention for all lookups
- VXX fallback to null if not available

---

## E5.7: Normalization Strategy

### Decision: Raw Storage, Normalize in ML Pipeline

Store raw values in the feature store. Normalize when building training datasets.

### Rationale

- **Flexibility**: Different models may prefer different scaling
- **Transparency**: Raw values easier to interpret and debug
- **Standard practice**: sklearn and other ML frameworks handle normalization

### Normalization in ML Pipeline

```python
from sklearn.preprocessing import StandardScaler, MinMaxScaler

# Load features from DB/CSV
df = pd.read_csv('prediction_features.csv')

# Define feature columns
NUMERIC_FEATURES = [
    'channel_accuracy_30d',
    'channel_accuracy_trend',
    'ticker_bullish_ratio_30d',
    'mention_confidence',
    'spy_return_7d',
    'vxx_close',
    # ... etc
]

# Standard scaling (z-score)
scaler = StandardScaler()
df[NUMERIC_FEATURES] = scaler.fit_transform(df[NUMERIC_FEATURES])

# Or min-max scaling
# scaler = MinMaxScaler()
# df[NUMERIC_FEATURES] = scaler.fit_transform(df[NUMERIC_FEATURES])
```

### Handling Nulls

```python
# Option 1: Fill with median
df[NUMERIC_FEATURES] = df[NUMERIC_FEATURES].fillna(df[NUMERIC_FEATURES].median())

# Option 2: Fill with 0 (after scaling, represents "no information")
df[NUMERIC_FEATURES] = df[NUMERIC_FEATURES].fillna(0)

# Option 3: Use imputer
from sklearn.impute import SimpleImputer
imputer = SimpleImputer(strategy='median')
df[NUMERIC_FEATURES] = imputer.fit_transform(df[NUMERIC_FEATURES])
```

---

## E5.8: Feature Store Operations

### Build Features for Single Mention

```typescript
async function buildPredictionFeatures(
  mentionId: number
): Promise<PredictionFeatures> {
  // Get mention and video details
  const mention = await getMention(mentionId);
  if (!mention) throw new Error(`Mention ${mentionId} not found`);

  const video = await getVideo(mention.videoId);
  if (!video) throw new Error(`Video ${mention.videoId} not found`);

  const mentionDate = video.publishedAt.split('T')[0];

  // Get outcomes (may be partial or null for recent predictions)
  const outcomes = await getOutcomesForMention(mentionId);
  const outcomeMap = new Map(outcomes.map(o => [o.windowDays, o.hit]));

  // Gather all features
  const channelFeatures = await getChannelFeaturesForPrediction(
    video.channelId,
    mentionDate
  );
  const tickerFeatures = await getTickerFeaturesForPrediction(
    mention.ticker,
    mentionDate
  );
  const crossFeatures = await getChannelTickerFeatures(
    video.channelId,
    mention.ticker,
    mentionDate
  );
  const temporalFeatures = getTemporalFeatures(mentionDate);
  const marketFeatures = await getMarketContextFeatures(mentionDate);

  return {
    mentionId,
    ticker: mention.ticker,
    channelId: video.channelId,
    mentionDate,

    // Targets
    hit7d: outcomeMap.get(7) ?? null,
    hit30d: outcomeMap.get(30) ?? null,
    hit90d: outcomeMap.get(90) ?? null,
    hit180d: outcomeMap.get(180) ?? null,

    // Channel features
    channelAccuracy7d: channelFeatures?.channelAccuracy7d ?? null,
    channelAccuracy30d: channelFeatures?.channelAccuracy30d ?? null,
    channelAccuracy90d: channelFeatures?.channelAccuracy90d ?? null,
    channelAccuracyTrend: channelFeatures?.channelAccuracyTrend ?? null,
    channelVelocityTrend: channelFeatures?.channelVelocityTrend ?? null,
    channelAvgConfidence30d: channelFeatures?.channelAvgConfidence30d ?? null,
    channelVideos30d: channelFeatures?.channelVideos30d ?? null,
    channelUniqueTickers30d: channelFeatures?.channelUniqueTickers30d ?? null,

    // Ticker features
    tickerBullishRatio30d: tickerFeatures?.tickerBullishRatio30d ?? null,
    tickerMentionVelocity7d: tickerFeatures?.tickerMentionVelocity7d ?? null,
    tickerWeightedConfidence30d: tickerFeatures?.tickerWeightedConfidence30d ?? null,
    tickerHitRate30d: tickerFeatures?.tickerHitRate30d ?? null,
    tickerUniqueChannels30d: tickerFeatures?.tickerUniqueChannels30d ?? null,

    // Cross features
    channelTickerHitRate: crossFeatures.channelTickerHitRate,
    channelTickerCount: crossFeatures.channelTickerCount,

    // Mention features
    mentionConfidence: mention.confidence,
    mentionSentiment: mention.sentiment as 'bullish' | 'bearish',

    // Temporal features
    dayOfWeek: temporalFeatures.dayOfWeek,
    isMonday: temporalFeatures.isMonday,
    isFriday: temporalFeatures.isFriday,
    dayOfMonth: temporalFeatures.dayOfMonth,
    isMonthEnd: temporalFeatures.isMonthEnd,
    isMonthStart: temporalFeatures.isMonthStart,

    // Market context
    spyReturn7d: marketFeatures.spyReturn7d,
    vxxClose: marketFeatures.vxxClose,

    featuresBuiltAt: new Date().toISOString(),
  };
}
```

### Batch Build All Features

```typescript
interface FeatureBuildReport {
  total: number;
  built: number;
  skipped: number;
  errors: string[];
}

async function buildAllPredictionFeatures(): Promise<FeatureBuildReport> {
  const mentions = await getAllMentions();
  let built = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const mention of mentions) {
    try {
      const features = await buildPredictionFeatures(mention.id!);
      await savePredictionFeatures(features);
      built++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`Mention ${mention.id}: ${msg}`);
      skipped++;
    }
  }

  return {
    total: mentions.length,
    built,
    skipped,
    errors
  };
}
```

### Update Targets When Outcomes Mature

```typescript
async function updatePredictionTargets(mentionId: number): Promise<void> {
  const outcomes = await getOutcomesForMention(mentionId);

  if (outcomes.length === 0) return;

  // Build update object
  const hit7d = outcomes.find(o => o.windowDays === 7)?.hit;
  const hit30d = outcomes.find(o => o.windowDays === 30)?.hit;
  const hit90d = outcomes.find(o => o.windowDays === 90)?.hit;
  const hit180d = outcomes.find(o => o.windowDays === 180)?.hit;

  await db.run(`
    UPDATE prediction_features
    SET
      hit_7d = COALESCE(?, hit_7d),
      hit_30d = COALESCE(?, hit_30d),
      hit_90d = COALESCE(?, hit_90d),
      hit_180d = COALESCE(?, hit_180d)
    WHERE mention_id = ?
  `, [
    hit7d !== undefined ? (hit7d ? 1 : 0) : null,
    hit30d !== undefined ? (hit30d ? 1 : 0) : null,
    hit90d !== undefined ? (hit90d ? 1 : 0) : null,
    hit180d !== undefined ? (hit180d ? 1 : 0) : null,
    mentionId
  ]);
}
```

### Integration with E3 Validation

After validation workflow scores an outcome, update the corresponding feature target:

```typescript
// In validation workflow, after saving outcomes:
for (const outcome of outcomes) {
  await updatePredictionTargets(outcome.mentionId);
}
```

---

## E5.9: Export for ML Training

### Export to CSV

```typescript
interface ExportOptions {
  targetWindow: 7 | 30 | 90 | 180;
  minDate?: string;
  maxDate?: string;
  onlyComplete?: boolean;  // only rows where target is not null
  outputPath: string;
}

async function exportTrainingDataset(options: ExportOptions): Promise<number> {
  const targetColumn = `hit_${options.targetWindow}d`;

  let conditions = ['1=1'];
  const params: any[] = [];

  if (options.onlyComplete) {
    conditions.push(`${targetColumn} IS NOT NULL`);
  }
  if (options.minDate) {
    conditions.push('mention_date >= ?');
    params.push(options.minDate);
  }
  if (options.maxDate) {
    conditions.push('mention_date <= ?');
    params.push(options.maxDate);
  }

  const query = `
    SELECT * FROM prediction_features
    WHERE ${conditions.join(' AND ')}
    ORDER BY mention_date
  `;

  const rows = await db.all(query, params);

  // Write to CSV
  await writeCSV(options.outputPath, rows);

  return rows.length;
}
```

### Feature Column List

```typescript
// Features for ML (excludes identifiers and targets)
export const FEATURE_COLUMNS = [
  // Channel features
  'channel_accuracy_7d',
  'channel_accuracy_30d',
  'channel_accuracy_90d',
  'channel_accuracy_trend',
  'channel_velocity_trend',
  'channel_avg_confidence_30d',
  'channel_videos_30d',
  'channel_unique_tickers_30d',

  // Ticker features
  'ticker_bullish_ratio_30d',
  'ticker_mention_velocity_7d',
  'ticker_weighted_confidence_30d',
  'ticker_hit_rate_30d',
  'ticker_unique_channels_30d',

  // Cross features
  'channel_ticker_hit_rate',
  'channel_ticker_count',

  // Mention features
  'mention_confidence',
  'mention_sentiment',  // Needs encoding: bullish=1, bearish=0

  // Temporal features
  'day_of_week',
  'is_monday',
  'is_friday',
  'day_of_month',
  'is_month_end',
  'is_month_start',

  // Market context
  'spy_return_7d',
  'vxx_close',
] as const;

// Categorical features (need encoding)
export const CATEGORICAL_FEATURES = ['mention_sentiment'];

// Target columns
export const TARGET_COLUMNS = ['hit_7d', 'hit_30d', 'hit_90d', 'hit_180d'];
```

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E5.1 | `prediction_features` table with all targets |
| E5.2 | `getChannelFeaturesForPrediction()` - day-before lookup |
| E5.3 | `getTickerFeaturesForPrediction()` - day-before lookup |
| E5.4 | `getChannelTickerFeatures()` - rate and count |
| E5.5 | `getTemporalFeatures()` - day of week, month patterns |
| E5.6 | `getMarketContextFeatures()` - SPY momentum, VXX |
| E5.7 | Normalization strategy (raw storage, normalize in ML) |
| E5.8 | `buildPredictionFeatures()`, `updatePredictionTargets()` |
| E5.9 | `exportTrainingDataset()` with filtering options |

## Key Decisions

- **No look-ahead bias**: All features use day-before snapshots
- **All targets stored**: 7d, 30d, 90d, 180d for model flexibility
- **Raw storage**: Normalize in ML pipeline, not in feature store
- **Both rate and count**: For channel-ticker cross features
- **Market context**: SPY momentum and VXX volatility

## Execution Order

1. E5.1 - Create prediction_features table
2. E5.2-E5.6 - Implement feature lookup functions
3. E5.8 - Build and update operations
4. E5.9 - Export functionality
5. Integration with E3 validation for target updates

## Dependencies

- E4: `channel_features` and `ticker_aggregations` tables
- E3: `outcomes` table for targets
- E2: Price data for market context features
