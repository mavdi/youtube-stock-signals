# Alpha Machine Strategy

## Vision

Build a money-making machine that generates validated buy/sell signals for US equities using alternative data sources, starting with YouTube finance channels.

## Goals

1. **Phase A (Current):** Automated signals with manual execution
2. **Phase C (Future):** Fully automated trading once edge is validated

## Scope

| Dimension | Decision |
|-----------|----------|
| Market | US Equities only |
| Timeframes | Swing trading (1-4 weeks) + Position trading (1-6 months) |
| Data source (V1) | YouTube finance channels |
| Edge hypothesis | Alt data is under-analyzed; let ML discover patterns with alpha |
| LLM approach | Local models (Mistral/Ollama) to minimize cost |
| Orchestration | Temporal workflows for pipelines and state machines |

## Success Criteria (V1)

- [ ] Data pipeline working end-to-end
- [ ] Statistical insights in notebooks (channel accuracy, hit/miss rates)
- [ ] ML models generating buy/sell signals
- [ ] Backtested evidence of positive excess returns

---

## Architecture

### Layer Stack (Bottom to Top)

```
┌─────────────────────────────────────────────────────────────────┐
│ Layer 7: Notebooks & Analysis                                    │
│ - Statistical exploration, visualizations, backtest reports      │
├─────────────────────────────────────────────────────────────────┤
│ Layer 6: ML & Signals                                            │
│ - Model training, backtesting, signal generation                 │
├─────────────────────────────────────────────────────────────────┤
│ Layer 5: Features                                                │
│ - Transform aggregations into ML-ready feature vectors           │
├─────────────────────────────────────────────────────────────────┤
│ Layer 4: Aggregations                                            │
│ - Rolling windows, snapshots, channel/ticker stats               │
├─────────────────────────────────────────────────────────────────┤
│ Layer 3: Validation                                              │
│ - Match predictions to price outcomes, calculate hit/miss        │
├─────────────────────────────────────────────────────────────────┤
│ Layer 2: Extraction                                              │
│ - LLM extracts: ticker, sentiment, confidence, prediction        │
├─────────────────────────────────────────────────────────────────┤
│ Layer 1: Ingestion                                               │
│ - Video discovery, transcripts, price data                       │
├─────────────────────────────────────────────────────────────────┤
│ Layer 0: Data Sources                                            │
│ - YouTube channels, Tiingo (price data)                          │
└─────────────────────────────────────────────────────────────────┘
```

### Backfill as Core Capability

Backfill uses the same pipeline as normal processing:
- Discovery fetches historical videos instead of just new ones
- Same transcript → extraction → validation flow
- Aggregation rebuild triggered after bulk processing

```
backfill(channel, since_date)
  ├── Discover historical videos → existing pipeline
  │     └── transcript → extraction → validation
  ├── Fetch missing price history for discovered tickers
  ├── Rebuild aggregations for affected date range
  └── Done. Ready for ML.
```

---

## Key Definitions

### Hit Criteria

A prediction is a "hit" only if it generates **alpha** (excess return vs market):

| Sentiment | Hit Condition |
|-----------|---------------|
| Bullish | `ticker_return - spy_return >= 2%` |
| Bearish | `ticker_return - spy_return <= -2%` |

This targets risk-adjusted returns (Sharpe-like), not just directionality.

### Accuracy Trend

Simple recent vs historical comparison:
```
accuracy_trend = hit_rate_30d - hit_rate_90d
```
Positive = improving, Negative = declining.

### Extraction Schema

```typescript
{
  ticker: string;           // Normalized (GOOGL → GOOG)
  sentiment: "bullish" | "bearish";
  confidence: number;       // 0-1, how confident the creator sounds
  prediction?: string;      // "will reach $200 by March"
  priceTarget?: number;     // explicit price target if given
  timeframe?: string;       // "30 days", "by Q2", etc.
}
```

---

## Epics

### E1: Ingestion & Extraction

**Status:** ~70% complete

| Phase | Description | Tests |
|-------|-------------|-------|
| E1.1 | Ticker normalization - dedupe GOOG/GOOGL, filter non-equities | `normalize("GOOGL") === "GOOG"`, `isEquity("BTC") === false` |
| E1.2 | Extraction enhancement - add confidence, prediction, price target, timeframe | Extraction returns full schema |
| E1.3 | Extraction validation - handle edge cases (no tickers, ambiguous sentiment) | Graceful handling of empty/ambiguous content |
| E1.4 | Channel metadata - store subscriber count, avg views for weighting | Channel metadata stored and retrievable |
| E1.5 | Unknown ticker handling - log/flag for review, don't silently drop | Unknown tickers go to review queue |

---

### E2: Price Data Integration

**Status:** ~20% complete (Tiingo integrated, storage not done)

| Phase | Description | Tests |
|-------|-------------|-------|
| E2.1 | Price data schema - `{ticker, date, open, high, low, close, volume, adjusted_close}` | Schema with proper indexes |
| E2.2 | Price storage layer - store fetched prices, handle upserts | Insert same price twice = no duplicate |
| E2.3 | Historical backfill - populate 2+ years for tracked tickers | Can fetch 2 years of AAPL prices |
| E2.4 | Daily sync workflow - Temporal workflow after market close | Daily sync runs, is idempotent |
| E2.5 | Price lookup API - `getPrice(ticker, date)`, `getPriceWindow(ticker, date, windows)` | `getPriceWindow("AAPL", date, [7,30])` returns correct prices |
| E2.6 | Handle edge cases - weekends, holidays, delistings | Christmas returns Dec 24 close |

---

### E3: Validation Layer

**Status:** Not started

| Phase | Description | Tests |
|-------|-------------|-------|
| E3.1 | Prediction record schema - extend with `price_at_extraction`, `market_return_at_windows` | Schema complete |
| E3.2 | Outcome calculation - `pct_change`, `excess_return`, `direction` | Calculations correct |
| E3.3 | Hit definition - bullish: excess >= 2%, bearish: excess <= -2% | AAPL +5%, SPY +3% → bullish hit: true |
| E3.4 | Volatility adjustment (future) - scale threshold with VIX | Deferred to later phase |
| E3.5 | Validation workflow - daily fill of windows as they become available | 8-day-old extraction gets 7d window filled |
| E3.6 | Backfill validation - retroactive population | 6-month-old extraction has all windows |
| E3.7 | Price target validation - did price reach target in timeframe? | Target $200, reached $205 = target_hit: true |

---

### E4: Aggregations & Time Series

**Status:** Not started

| Phase | Description | Tests |
|-------|-------------|-------|
| E4.1 | Channel aggregations - `hit_rate_Xd`, `avg_excess_return`, `accuracy_trend` | 10 hits / 15 predictions = 66.7% hit rate |
| E4.2 | Ticker aggregations - `mention_count`, `bullish_ratio`, `consensus_accuracy` | Calculations correct |
| E4.3 | Time series snapshots - daily snapshots of channel/ticker stats | Snapshots exist for each day |
| E4.4 | Video velocity - videos per day/week by channel | 5 videos in 7 days = 0.71/day |
| E4.5 | Rolling windows - 7d/30d/90d rolling aggregations | Rolling 30d updates daily, drops old data |
| E4.6 | Cross-sectional - which channels hot, which tickers have bullish consensus | Point-in-time queries work |

---

### E5: Feature Engineering

**Status:** Not started

| Phase | Description | Tests |
|-------|-------------|-------|
| E5.1 | Feature schema design - define feature vector structure | Schema documented |
| E5.2 | Channel features - `hit_rate_30d`, `accuracy_trend`, `prediction_volume` | Features computed correctly |
| E5.3 | Ticker features - `bullish_ratio`, `mention_velocity`, `consensus_accuracy` | Features computed correctly |
| E5.4 | Cross features - `channel_ticker_accuracy` (this channel on this ticker) | Cross-accuracy isolated correctly |
| E5.5 | Temporal features - day of week, days since last prediction/hit | Features computed correctly |
| E5.6 | Normalization - z-scores, percentile ranks | Z-scores have mean ~0, std ~1 |
| E5.7 | Feature store - store with timestamps, no look-ahead bias | Can retrieve features as of historical date |

**Example feature vector:**
```javascript
{
  channel_hit_rate_30d: 0.72,
  channel_accuracy_trend: +0.08,
  channel_volume_30d: 45,
  ticker_bullish_ratio: 0.85,
  ticker_mention_velocity_7d: 2.3,
  channel_ticker_hit_rate: 0.80,
  days_since_channel_last_hit: 3,
  outcome_30d: 1  // target for training
}
```

---

### E6: ML Pipeline & Signals

**Status:** Not started

| Phase | Description | Tests |
|-------|-------------|-------|
| E6.1 | Training data preparation - features + outcome labels | Dataset built correctly |
| E6.2 | Train/test split - time-based, no future leakage | No test data in training |
| E6.3 | Baseline models - Logistic Regression, Random Forest, Gradient Boosting | Models train without error |
| E6.4 | Model evaluation - precision, recall, F1, simulated returns | Model beats random baseline |
| E6.5 | Backtesting framework - simulate trading with signals | Returns calculated correctly |
| E6.6 | Signal generation - `{ticker, direction, confidence, window}` | Signals have required fields |
| E6.7 | Signal filtering - confidence threshold, position limits | Filtering rules applied |
| E6.8 | Time series models (future) - LSTM, Temporal GCN | Deferred to later phase |

**Key metrics:**
- Win rate (% of signals that hit)
- Average excess return per signal
- Sharpe ratio of signal-based strategy
- Max drawdown

---

### E7: Notebooks & Analysis

**Status:** Not started

| Phase | Description | Tests |
|-------|-------------|-------|
| E7.1 | Data access layer - easy notebook access to all tables | Query any table without raw SQL |
| E7.2 | Channel analysis notebook - rankings, accuracy, trends | Rankings match manual calculation |
| E7.3 | Ticker analysis notebook - sentiment distribution, patterns | Visualizations render correctly |
| E7.4 | Time series notebook - accuracy over time, velocity, correlation | Charts show correct data |
| E7.5 | Hit/miss deep dive - feature importance, distinguishing patterns | Analysis runs without error |
| E7.6 | Backtest results notebook - equity curves, drawdowns | Equity curve matches backtest output |
| E7.7 | Exploratory notebook template - quick-start for ad-hoc | Template works out of box |

**Example visualizations:**
- Channel accuracy leaderboard (bar chart)
- Hit rate over time by channel (line chart)
- Ticker sentiment heatmap (bullish/bearish by week)
- Equity curve from backtest (cumulative returns)
- Feature correlation matrix
- Confusion matrix for model predictions

---

### E8: Backfill System

**Status:** ~30% complete

| Phase | Description | Tests |
|-------|-------------|-------|
| E8.1 | Historical video discovery - extend discovery to fetch older videos | Pagination and date filtering work |
| E8.2 | Backfill trigger - command: "process channel X back to date Y" | Triggers existing pipeline |
| E8.3 | Price backfill hook - after extraction, fetch price history for new tickers | Prices fetched for discovered tickers |
| E8.4 | Aggregation rebuild trigger - after backfill, rebuild snapshots | Snapshots regenerated for date range |
| E8.5 | Incremental detection - skip already processed videos/extractions | Re-run doesn't duplicate |
| E8.6 | Backfill monitoring - progress tracking, resume on failure | Can resume from failure point |

---

## Dependencies & Execution Order

```
E1 → E2 → E3 → E4 → E5 → E6
                 ↘
                  E7 (can parallelize after E3)

E8 spans E1-E4 (uses same pipeline)
```

**Suggested execution order:**

1. **E1 completion** - Ticker normalization, extraction enhancements
2. **E2 completion** - Price storage and lookup
3. **E3** - Validation layer (unlocks everything)
4. **E8 partial** - Backfill enough data for analysis
5. **E4** - Aggregations
6. **E7 partial** - Basic notebooks for exploration
7. **E5** - Feature engineering
8. **E6** - ML pipeline
9. **E7 completion** - Full analysis suite

---

## Technical Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Orchestration | Temporal | Easy local dev, scalable in prod, built-in resume/retry |
| LLM | Local (Mistral/Ollama) | Cost control, simpler models often better for extraction |
| Price data | Tiingo | Already integrated |
| Database | SQLite (current) | Sufficient for MVP, migrate later if needed |
| ML framework | TBD | Scikit-learn for baseline, PyTorch for advanced |

---

## Future Enhancements (Post V1)

- Additional data sources: Reddit, Polymarket, SEC filings
- Volatility-adjusted hit thresholds (VIX scaling)
- Time series ML models (LSTM, Temporal GCN)
- Automated trading execution (Phase C)
- Real-time signal alerts
- Multi-asset expansion (crypto, ETFs)
