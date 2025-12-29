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

  -- Cross features (this channel on this ticker, per window)
  channel_ticker_hit_rate_7d REAL,
  channel_ticker_hit_rate_30d REAL,
  channel_ticker_hit_rate_90d REAL,
  channel_ticker_hit_rate_180d REAL,
  channel_ticker_count INTEGER,

  -- Temporal features
  day_of_week INTEGER,       -- 0=Sunday, 6=Saturday
  is_monday INTEGER,         -- 1/0
  is_friday INTEGER,         -- 1/0
  day_of_month INTEGER,      -- 1-31
  is_month_end INTEGER,      -- 1/0 (last 3 days)
  is_month_start INTEGER,    -- 1/0 (first 3 days)

  -- Market context features
  spy_return_7d REAL,           -- SPY return in 7 days prior
  spy_realized_vol_20d REAL,    -- SPY 20-day realized volatility (annualized)

  -- Cold-start indicator features
  channel_is_new INTEGER DEFAULT 0,    -- 1 if channel has < MIN_PREDICTIONS outcomes
  ticker_is_new INTEGER DEFAULT 0,     -- 1 if ticker has no prior aggregations
  channel_sample_size INTEGER DEFAULT 0,  -- Number of outcomes for this channel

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

  // Cross features (per-window for training flexibility)
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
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
  spyRealizedVol20d: number | null;

  // Cold-start indicators
  channelIsNew: boolean;
  tickerIsNew: boolean;
  channelSampleSize: number;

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
  // Cold-start indicators
  channelIsNew: boolean;
  channelSampleSize: number;
}

// Maximum age for feature snapshots - older data is considered stale
const MAX_FEATURE_AGE_DAYS = 7;
const MIN_PREDICTIONS_FOR_ESTABLISHED = 20;

// Population defaults (cached, refreshed weekly)
interface PopulationStats {
  avgAccuracy30d: number;
  avgVelocityTrend: number;
  avgConfidence30d: number;
}

let populationStatsCache: PopulationStats | null = null;

async function getPopulationStats(): Promise<PopulationStats> {
  if (populationStatsCache) return populationStatsCache;

  const stats = await db.get(`
    SELECT
      AVG(accuracy_30d) as avg_accuracy_30d,
      AVG(velocity_trend) as avg_velocity_trend,
      AVG(avg_confidence_30d) as avg_confidence_30d
    FROM channel_features
    WHERE date = (SELECT MAX(date) FROM channel_features)
      AND accuracy_30d IS NOT NULL
  `);

  populationStatsCache = {
    avgAccuracy30d: stats.avg_accuracy_30d ?? 0.5,
    avgVelocityTrend: stats.avg_velocity_trend ?? 1.0,
    avgConfidence30d: stats.avg_confidence_30d ?? 0.5,
  };

  return populationStatsCache;
}

async function getChannelFeaturesForPrediction(
  channelId: string,
  mentionDate: string
): Promise<ChannelPredictionFeatures> {
  // Look up features from day BEFORE mention (no look-ahead)
  const lookupDate = subtractDays(mentionDate, 1);
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

  // Find closest available snapshot within staleness window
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
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `, [channelId, lookupDate, minDate]);

  // Get sample size for this channel (for cold-start detection)
  const sampleInfo = await db.get(`
    SELECT COUNT(*) as total
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = 30
      AND date(o.mention_date, '+30 days') <= ?
  `, [channelId, lookupDate]);

  const sampleSize = sampleInfo?.total ?? 0;
  const isNew = !row || sampleSize < MIN_PREDICTIONS_FOR_ESTABLISHED;

  // If no recent snapshot, use population priors instead of null
  if (!row) {
    const pop = await getPopulationStats();
    return {
      channelAccuracy7d: pop.avgAccuracy30d,
      channelAccuracy30d: pop.avgAccuracy30d,
      channelAccuracy90d: pop.avgAccuracy30d,
      channelAccuracyTrend: 0,  // No trend for new channels
      channelVelocityTrend: pop.avgVelocityTrend,
      channelAvgConfidence30d: pop.avgConfidence30d,
      channelVideos30d: 0,
      channelUniqueTickers30d: 0,
      channelIsNew: true,
      channelSampleSize: 0,
    };
  }

  return {
    channelAccuracy7d: row.accuracy_7d,
    channelAccuracy30d: row.accuracy_30d,
    channelAccuracy90d: row.accuracy_90d,
    channelAccuracyTrend: row.accuracy_trend,
    channelVelocityTrend: row.velocity_trend,
    channelAvgConfidence30d: row.avg_confidence_30d,
    channelVideos30d: row.videos_30d,
    channelUniqueTickers30d: row.unique_tickers_30d,
    channelIsNew: isNew,
    channelSampleSize: sampleSize,
  };
}
```

### Cold-Start Handling

| Scenario | channelIsNew | channelSampleSize | Feature Values |
|----------|--------------|-------------------|----------------|
| No snapshot exists | true | 0 | Population averages |
| Snapshot exists, n < 20 | true | n | Actual values (but flagged) |
| Snapshot exists, n >= 20 | false | n | Actual values |

The `channelIsNew` feature lets the ML model learn how much to trust uncertain data.

### Tests

- Uses snapshot from day before mention
- Falls back to most recent available if exact date missing
- Returns population priors (not null) if no snapshots exist
- `channelIsNew = true` when sample size < 20
- `channelSampleSize` reflects mature outcomes only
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
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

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
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `, [ticker, lookupDate, minDate]);

  // Return null for stale data (same logic as channel features)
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

Store all window variants so features match the model being trained (7d model uses 7d cross-features, etc.):

```typescript
interface ChannelTickerFeatures {
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
  channelTickerCount: number;
}

const MIN_PREDICTIONS_FOR_ACCURACY = 20;  // Same threshold as E4.1

async function getChannelTickerFeatures(
  channelId: string,
  ticker: string,
  asOfDate: string  // Renamed for clarity - the date we're "standing on"
): Promise<ChannelTickerFeatures> {
  // Get counts and hits for all windows
  // CRITICAL: Only include outcomes that were MATURE by asOfDate
  const results = await db.all(`
    SELECT
      o.window_days,
      COUNT(*) as count,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND m.ticker = ?
      AND o.mention_date < ?
      -- CRITICAL: Outcome must have matured before asOfDate
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
    GROUP BY o.window_days
  `, [channelId, ticker, asOfDate, asOfDate]);

  const byWindow = new Map(results.map(r => [r.window_days, r]));

  function getHitRate(windowDays: number): number | null {
    const data = byWindow.get(windowDays);
    if (!data || data.count < MIN_PREDICTIONS_FOR_ACCURACY) return null;
    return data.hits / data.count;
  }

  // Total count across all windows (for sample size indicator)
  const totalCount = results.reduce((sum, r) => sum + r.count, 0);

  return {
    channelTickerHitRate7d: getHitRate(7),
    channelTickerHitRate30d: getHitRate(30),
    channelTickerHitRate90d: getHitRate(90),
    channelTickerHitRate180d: getHitRate(180),
    channelTickerCount: totalCount,
  };
}
```

### Interpretation

- `channelTickerHitRate{N}d`: How accurate is this channel on this ticker at the N-day horizon?
- `channelTickerCount`: Total mentions (across all windows) for sample size confidence.

**Important:** When training a 7d model, use `channelTickerHitRate7d`. When training 30d, use `channelTickerHitRate30d`. Mismatched windows corrupt the signal.

### Tests

- Rate calculated per window from historical outcomes
- Minimum sample size applied (20 predictions)
- Rate null when count < 20
- **Outcome maturity filter**: Only counts outcomes where `mention_date + window_days <= asOfDate`
- Only uses outcomes before mention date
- All four windows populated independently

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

### Why Not VXX

Originally planned to use VXX (volatility ETN) as volatility proxy. Problems:

1. **Contango decay** - VXX loses ~50% per year structurally. A price of $20 in 2023 ≠ $20 in 2020.
2. **Reverse splits** - VXX has had multiple reverse splits, breaking historical comparisons.
3. **Termination risk** - ETNs can be terminated/reconstructed.

**Solution:** Use **SPY realized volatility** instead - calculated from price data we already have.

### Implementation

```typescript
interface MarketContextFeatures {
  spyReturn7d: number | null;        // Market momentum
  spyRealizedVol20d: number | null;  // Realized volatility (annualized)
}

async function getMarketContextFeatures(
  mentionDate: string
): Promise<MarketContextFeatures> {
  const lookupDate = subtractDays(mentionDate, 1);
  const lookback7d = subtractDays(mentionDate, 8);
  const lookback21d = subtractDays(mentionDate, 22);  // 20 trading days + buffer

  // SPY momentum: 7-day return prior to prediction
  const spyPrior = await getPriceAt('SPY', lookback7d);
  const spyCurrent = await getPriceAt('SPY', lookupDate);

  const spyReturn7d = (spyPrior && spyCurrent)
    ? (spyCurrent.price - spyPrior.price) / spyPrior.price
    : null;

  // SPY realized volatility: 20-day standard deviation of returns, annualized
  const spyPrices = await getPriceRange('SPY', lookback21d, lookupDate);

  let spyRealizedVol20d: number | null = null;
  if (spyPrices.length >= 15) {  // Need minimum prices for meaningful vol
    const returns = calculateDailyReturns(spyPrices);
    const stdDev = standardDeviation(returns);
    spyRealizedVol20d = stdDev * Math.sqrt(252);  // Annualize
  }

  return {
    spyReturn7d,
    spyRealizedVol20d,
  };
}

function calculateDailyReturns(prices: Price[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const ret = (prices[i].adjClose - prices[i-1].adjClose) / prices[i-1].adjClose;
    returns.push(ret);
  }
  return returns;
}

function standardDeviation(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (n - 1);
  return Math.sqrt(variance);
}
```

### Interpretation

| Feature | High Value | Low Value |
|---------|------------|-----------|
| spyReturn7d | Market rallying (bullish bias) | Market falling (bearish bias) |
| spyRealizedVol20d | High volatility (~0.25+ = 25%+) | Low volatility (~0.10 = 10%) |

**Typical ranges for spyRealizedVol20d:**
- Normal markets: 0.10 - 0.15 (10-15% annualized)
- Elevated: 0.15 - 0.25 (15-25%)
- Crisis: 0.25+ (25%+, e.g., March 2020 was 80%+)

### Tests

- SPY return calculated correctly
- Realized volatility annualized correctly (multiply by √252)
- Handles missing price data gracefully
- Uses day before mention for all lookups
- Minimum 15 prices required for volatility (otherwise null)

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
// Note: Use getFeatureColumnsForWindow() to get window-matched cross features
export const BASE_FEATURE_COLUMNS = [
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

  // Cross features (window-specific - see getFeatureColumnsForWindow)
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
  'spy_realized_vol_20d',  // Replaced vxx_close (see E5.6)

  // Cold-start indicators
  'channel_is_new',
  'ticker_is_new',
  'channel_sample_size',
] as const;

/**
 * Get feature columns for a specific target window.
 * Cross features must match the target window to avoid signal leakage.
 */
export function getFeatureColumnsForWindow(
  targetWindow: 7 | 30 | 90 | 180
): string[] {
  return [
    ...BASE_FEATURE_COLUMNS,
    `channel_ticker_hit_rate_${targetWindow}d`,  // Window-matched cross feature
  ];
}

// Categorical features (need encoding)
export const CATEGORICAL_FEATURES = ['mention_sentiment'];

// Target columns
export const TARGET_COLUMNS = ['hit_7d', 'hit_30d', 'hit_90d', 'hit_180d'];
```

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E5.1 | `prediction_features` table with all targets + per-window cross features |
| E5.2 | `getChannelFeaturesForPrediction()` - day-before lookup with staleness check |
| E5.3 | `getTickerFeaturesForPrediction()` - day-before lookup with staleness check |
| E5.4 | `getChannelTickerFeatures()` - all four window variants + count |
| E5.5 | `getTemporalFeatures()` - day of week, month patterns |
| E5.6 | `getMarketContextFeatures()` - SPY momentum + realized volatility |
| E5.7 | Normalization strategy (raw storage, normalize in ML) |
| E5.8 | `buildPredictionFeatures()`, `updatePredictionTargets()` |
| E5.9 | `exportTrainingDataset()` with filtering options |

## Key Decisions

- **No look-ahead bias**: All features use day-before snapshots
- **Outcome maturity filter**: Cross features only count outcomes where `mention_date + window_days <= asOfDate`
- **Staleness check**: MAX_FEATURE_AGE_DAYS = 7, older data triggers population priors
- **Population priors for cold start**: New channels/tickers get population averages, not nulls
- **Cold-start indicators**: `channel_is_new`, `ticker_is_new`, `channel_sample_size` let ML learn trust levels
- **All targets stored**: 7d, 30d, 90d, 180d for model flexibility
- **Per-window cross features**: `channel_ticker_hit_rate_{7,30,90,180}d` - use window-matched feature
- **MIN_PREDICTIONS threshold**: Cross features require 20+ predictions (consistent with E4)
- **SPY realized volatility**: Replaced VXX (has structural decay issues) with 20-day realized vol
- **Raw storage**: Normalize in ML pipeline, not in feature store

## Execution Order

1. E5.1 - Create prediction_features table
2. E5.2-E5.6 - Implement feature lookup functions
3. E5.8 - Build and update operations
4. E5.9 - Export functionality
5. Integration with E3 validation for target updates

## Dependencies

- E4: `channel_features` and `ticker_aggregations` tables
- E3: `outcomes` table for targets
- E2: Price data for market context features (SPY prices for volatility calc)

---

## E5.10: Test Suite

### Feature Temporal Integrity Tests

```typescript
// tests/unit/features/temporal-integrity.test.ts

describe('Feature Temporal Integrity', () => {
  describe('feature lookup dates', () => {
    it('should use day-before snapshot for channel features', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const mentionDate = '2024-06-15';

      // Create snapshots for June 13, 14, 15
      await insertChannelFeatures(db, { channelId, date: '2024-06-13', accuracy30d: 0.55 });
      await insertChannelFeatures(db, { channelId, date: '2024-06-14', accuracy30d: 0.60 });
      await insertChannelFeatures(db, { channelId, date: '2024-06-15', accuracy30d: 0.65 });

      const features = await getChannelFeaturesForPrediction(channelId, mentionDate);

      // Should use June 14 (day before), not June 15
      expect(features.channelAccuracy30d).toBe(0.60);
    });

    it('should fallback to most recent within staleness window', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const mentionDate = '2024-06-15';

      // Only snapshot from 3 days ago
      await insertChannelFeatures(db, { channelId, date: '2024-06-11', accuracy30d: 0.55 });

      const features = await getChannelFeaturesForPrediction(channelId, mentionDate);

      // Should use June 11 (within 7-day staleness window)
      expect(features.channelAccuracy30d).toBe(0.55);
    });

    it('should return population priors for stale data', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const mentionDate = '2024-06-15';

      // Snapshot from 10 days ago (beyond 7-day window)
      await insertChannelFeatures(db, { channelId, date: '2024-06-01', accuracy30d: 0.80 });

      // Seed population stats
      await seedPopulationStats(db, { avgAccuracy30d: 0.50 });

      const features = await getChannelFeaturesForPrediction(channelId, mentionDate);

      // Should use population average, not stale 80%
      expect(features.channelAccuracy30d).toBeCloseTo(0.50, 2);
      expect(features.channelIsNew).toBe(true);
    });
  });

  describe('no look-ahead guarantee', () => {
    it('should never use data from mention date or later', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const mentionDate = '2024-06-15';

      // Insert features with future knowledge
      await insertChannelFeatures(db, { channelId, date: '2024-06-15', accuracy30d: 0.90 });
      await insertChannelFeatures(db, { channelId, date: '2024-06-16', accuracy30d: 0.95 });
      await insertChannelFeatures(db, { channelId, date: '2024-06-14', accuracy30d: 0.55 });

      const features = await getChannelFeaturesForPrediction(channelId, mentionDate);

      // Must use June 14, never June 15 or 16
      expect(features.channelAccuracy30d).toBe(0.55);
    });
  });
});
```

### Cold-Start Handling Tests

```typescript
// tests/unit/features/cold-start.test.ts

describe('Cold-Start Handling', () => {
  describe('new channels', () => {
    it('should flag channels with no snapshot as new', async () => {
      const db = await createTestDatabase();
      await seedPopulationStats(db, { avgAccuracy30d: 0.50 });

      const features = await getChannelFeaturesForPrediction('new-channel', '2024-06-15');

      expect(features.channelIsNew).toBe(true);
      expect(features.channelSampleSize).toBe(0);
      expect(features.channelAccuracy30d).toBeCloseTo(0.50, 2);  // Population prior
    });

    it('should flag channels with small sample as new', async () => {
      const db = await createTestDatabase();
      const channelId = 'small-channel';

      // 10 outcomes (below MIN_PREDICTIONS_FOR_ESTABLISHED = 20)
      for (let i = 0; i < 10; i++) {
        await insertMentionWithOutcome(db, {
          channelId,
          mentionDate: subtractDays('2024-06-01', 31 + i),
          windowDays: 30,
          hit: i % 2 === 0
        });
      }
      await insertChannelFeatures(db, { channelId, date: '2024-06-14', accuracy30d: 0.60 });

      const features = await getChannelFeaturesForPrediction(channelId, '2024-06-15');

      expect(features.channelIsNew).toBe(true);
      expect(features.channelSampleSize).toBe(10);
      expect(features.channelAccuracy30d).toBe(0.60);  // Use actual, but flagged
    });

    it('should mark established channels as not new', async () => {
      const db = await createTestDatabase();
      const channelId = 'established-channel';

      // 30 outcomes (above threshold)
      for (let i = 0; i < 30; i++) {
        await insertMentionWithOutcome(db, {
          channelId,
          mentionDate: subtractDays('2024-06-01', 31 + i),
          windowDays: 30,
          hit: i % 2 === 0
        });
      }
      await insertChannelFeatures(db, { channelId, date: '2024-06-14', accuracy30d: 0.55 });

      const features = await getChannelFeaturesForPrediction(channelId, '2024-06-15');

      expect(features.channelIsNew).toBe(false);
      expect(features.channelSampleSize).toBe(30);
    });
  });

  describe('new tickers', () => {
    it('should flag tickers with no aggregations as new', async () => {
      const features = await getTickerFeaturesForPrediction('NEWSTOCK', '2024-06-15');

      expect(features).toBeNull();  // No data available
    });
  });
});
```

### Cross Feature Tests

```typescript
// tests/unit/features/cross-features.test.ts

describe('Channel-Ticker Cross Features', () => {
  describe('window matching', () => {
    it('should return separate hit rates per window', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const ticker = 'AAPL';

      // 25 mentions with different outcomes per window
      for (let i = 0; i < 25; i++) {
        const mentionDate = subtractDays('2024-03-01', i);
        await insertMention(db, { channelId, ticker, date: mentionDate });

        // 7d: 80% hit rate
        await insertOutcome(db, {
          mentionId: i,
          windowDays: 7,
          hit: i < 20
        });
        // 30d: 60% hit rate
        await insertOutcome(db, {
          mentionId: i,
          windowDays: 30,
          hit: i < 15
        });
      }

      const features = await getChannelTickerFeatures(channelId, ticker, '2024-06-15');

      expect(features.channelTickerHitRate7d).toBeCloseTo(0.80, 2);
      expect(features.channelTickerHitRate30d).toBeCloseTo(0.60, 2);
      expect(features.channelTickerCount).toBe(25);
    });

    it('should return null for windows with insufficient samples', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const ticker = 'AAPL';

      // Only 10 mentions
      for (let i = 0; i < 10; i++) {
        await insertMentionWithOutcome(db, {
          channelId,
          ticker,
          mentionDate: subtractDays('2024-03-01', i),
          windowDays: 30,
          hit: true
        });
      }

      const features = await getChannelTickerFeatures(channelId, ticker, '2024-06-15');

      // Below MIN_PREDICTIONS_FOR_ACCURACY = 20
      expect(features.channelTickerHitRate30d).toBeNull();
      expect(features.channelTickerCount).toBe(10);
    });
  });

  describe('outcome maturity filter', () => {
    it('should only count mature outcomes in cross features', async () => {
      const db = await createTestDatabase();
      const channelId = 'test-channel';
      const ticker = 'AAPL';
      const asOfDate = '2024-06-15';

      // 20 mature outcomes (from March)
      for (let i = 0; i < 20; i++) {
        await insertMentionWithOutcome(db, {
          channelId,
          ticker,
          mentionDate: subtractDays('2024-03-01', i),
          windowDays: 30,
          hit: true
        });
      }

      // 10 immature outcomes (from June - not mature by June 15)
      for (let i = 0; i < 10; i++) {
        await insertMentionWithOutcome(db, {
          channelId,
          ticker,
          mentionDate: `2024-06-0${i + 1}`,
          windowDays: 30,
          hit: false
        });
      }

      const features = await getChannelTickerFeatures(channelId, ticker, asOfDate);

      // Should only count the 20 mature outcomes
      expect(features.channelTickerCount).toBe(20);
      expect(features.channelTickerHitRate30d).toBeCloseTo(1.0, 2);  // 20/20 hits
    });
  });
});
```

### Market Context Tests

```typescript
// tests/unit/features/market-context.test.ts

describe('Market Context Features', () => {
  describe('SPY return calculation', () => {
    it('should calculate 7-day return correctly', async () => {
      const db = await createTestDatabase();

      await insertPrice(db, { ticker: 'SPY', date: '2024-06-07', adjClose: 500 });
      await insertPrice(db, { ticker: 'SPY', date: '2024-06-14', adjClose: 510 });

      const features = await getMarketContextFeatures('2024-06-15');

      expect(features.spyReturn7d).toBeCloseTo(0.02, 4);  // +2%
    });
  });

  describe('realized volatility calculation', () => {
    it('should annualize 20-day realized volatility', async () => {
      const db = await createTestDatabase();

      // Seed 25 days of SPY prices with ~1% daily moves
      for (let i = 0; i < 25; i++) {
        const date = subtractDays('2024-06-14', i);
        const noise = (Math.random() - 0.5) * 0.02;  // ~1% daily vol
        await insertPrice(db, {
          ticker: 'SPY',
          date,
          adjClose: 500 * (1 + noise * i)
        });
      }

      const features = await getMarketContextFeatures('2024-06-15');

      // Should be annualized (daily vol × √252)
      expect(features.spyRealizedVol20d).toBeGreaterThan(0.05);
      expect(features.spyRealizedVol20d).toBeLessThan(0.50);
    });

    it('should return null with insufficient prices', async () => {
      const db = await createTestDatabase();

      // Only 5 prices
      for (let i = 0; i < 5; i++) {
        await insertPrice(db, {
          ticker: 'SPY',
          date: subtractDays('2024-06-14', i),
          adjClose: 500
        });
      }

      const features = await getMarketContextFeatures('2024-06-15');

      expect(features.spyRealizedVol20d).toBeNull();
    });
  });
});
```

### Feature Build Integration Tests

```typescript
// tests/integration/feature-engineering.test.ts

describe('Feature Engineering Integration', () => {
  it('should build complete feature row with no look-ahead', async () => {
    const db = await createTestDatabase();

    // Setup complete data environment
    await seedChannel(db, { id: 'channel-1', name: 'Test Channel' });
    await seedMentions(db, { channelId: 'channel-1', startDate: '2024-01-01', endDate: '2024-06-01' });
    await seedOutcomes(db);
    await rebuildAggregationsWorkflow('2024-01-01', '2024-06-30');
    await seedPrices(db, ['SPY'], { startDate: '2024-01-01', endDate: '2024-07-01' });

    // Build features for a mention on June 1
    const mention = await getMentionOnDate(db, 'channel-1', '2024-06-01');
    const features = await buildPredictionFeatures(mention.id);

    // Verify no look-ahead
    expect(features.mentionDate).toBe('2024-06-01');

    // Channel features should be from May 31 or earlier
    const channelSnapshotDate = await getLastChannelSnapshotBefore(db, 'channel-1', '2024-06-01');
    expect(new Date(channelSnapshotDate)).toBeLessThan(new Date('2024-06-01'));

    // All required fields populated
    expect(features.channelAccuracy30d).not.toBeNull();
    expect(features.mentionConfidence).not.toBeNull();
    expect(features.spyReturn7d).not.toBeNull();

    // Cold-start indicators set
    expect(typeof features.channelIsNew).toBe('boolean');
    expect(typeof features.channelSampleSize).toBe('number');
  });

  it('should update targets when outcomes mature', async () => {
    const db = await createTestDatabase();

    const mentionId = await insertMention(db, {
      channelId: 'channel-1',
      ticker: 'AAPL',
      date: '2024-06-01'
    });

    // Build initial features (no outcomes yet)
    await buildPredictionFeatures(mentionId);
    let features = await getPredictionFeatures(db, mentionId);

    expect(features.hit7d).toBeNull();
    expect(features.hit30d).toBeNull();

    // Add 7d outcome
    await insertOutcome(db, { mentionId, windowDays: 7, hit: true });
    await updatePredictionTargets(mentionId);

    features = await getPredictionFeatures(db, mentionId);
    expect(features.hit7d).toBe(1);
    expect(features.hit30d).toBeNull();

    // Add 30d outcome
    await insertOutcome(db, { mentionId, windowDays: 30, hit: false });
    await updatePredictionTargets(mentionId);

    features = await getPredictionFeatures(db, mentionId);
    expect(features.hit7d).toBe(1);
    expect(features.hit30d).toBe(0);
  });
});
```
