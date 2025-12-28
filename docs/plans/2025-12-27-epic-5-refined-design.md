# Epic 5: Feature Engineering - Refined Design

> **Refined:** 2025-12-27 via brainstorming session

## Overview

Transform aggregations into ML-ready feature vectors for each prediction, with proper handling of look-ahead bias and support for multiple prediction targets.

## Key Decisions

| Topic | Decision | Rationale |
|-------|----------|-----------|
| Ticker features (no data) | Use population priors + `tickerIsNew` flag | Consistent with channel handling, keeps features non-null |
| Column name mapping | Map E4 columns to E5 interface in code | No schema changes needed, simpler |
| Mention date source | Use `mention.mention_date` | Canonical field used by outcomes, already computed |
| Cross-feature threshold | Per-window (20+ samples per window) | Statistically sound, tree models handle nulls well |
| Pipeline integration | Add Phase 4: `dailyFeatureBuildWorkflow` | Fully automated, features always current |
| Price range query | Add new `getPriceRange` activity | Clean API for volatility calculation |
| Target population | Build features fresh each day | Consistency over efficiency at our scale |
| Population stats | Query fresh each call | SQLite is fast, no caching complexity |
| Export functionality | Core function only | Defer CLI/workflow to Epic 6 (YAGNI) |

## Architecture

```
dailyPipelineWorkflow
├── Phase 1: dailyPriceSyncWorkflow (E2)
├── Phase 2: dailyValidationWorkflow (E3)
├── Phase 3: dailyAggregationsWorkflow (E4)
└── Phase 4: dailyFeatureBuildWorkflow (E5) ← NEW
```

## Schema

```sql
CREATE TABLE IF NOT EXISTS prediction_features (
  mention_id INTEGER PRIMARY KEY,
  ticker TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  mention_date TEXT NOT NULL,

  -- Targets (populated as outcomes mature)
  hit_7d INTEGER,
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
  mention_sentiment TEXT NOT NULL,

  -- Cross features (per window)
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

  -- Market context features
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

## New Files

| File | Purpose |
|------|---------|
| `src/lib/features.ts` | Core feature calculation functions (temporal, market context, etc.) |
| `src/activities/features.ts` | Feature-related activities (lookups, save, build) |
| `src/workflows/dailyFeatureBuild.ts` | Daily feature build workflow |

## Feature Lookup Logic

### Channel Features
1. Look up `channel_features` snapshot from day before mention
2. Fall back to most recent within 7-day staleness window
3. If no snapshot exists: use population priors, set `channelIsNew = true`
4. Count mature outcomes for `channelSampleSize`

### Ticker Features
1. Look up `ticker_aggregations` snapshot from day before mention
2. Fall back to most recent within 7-day staleness window
3. If no snapshot exists: use population priors, set `tickerIsNew = true`

### Cross Features
1. Query outcomes for this channel+ticker combination
2. Apply maturity filter: `mention_date + window_days <= asOfDate`
3. Calculate hit rate per window (7d, 30d, 90d, 180d)
4. Return null if window has < 20 samples

### Market Context
1. SPY 7-day return: `(price_t-1 - price_t-8) / price_t-8`
2. SPY realized volatility: 20-day stddev of returns × √252
3. Use `getPriceRange` activity for efficient batch query

## Constants

```typescript
const MAX_FEATURE_AGE_DAYS = 7;
const MIN_PREDICTIONS_FOR_ESTABLISHED = 20;
const MIN_PREDICTIONS_FOR_ACCURACY = 20;
const MIN_PRICES_FOR_VOLATILITY = 15;
```

## Dependencies

- E2: `prices` table, `getPriceAt`, new `getPriceRange`
- E3: `outcomes` table for targets
- E4: `channel_features`, `ticker_aggregations` tables
