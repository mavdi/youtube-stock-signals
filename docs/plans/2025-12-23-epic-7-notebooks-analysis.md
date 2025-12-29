# Epic 7: Notebooks & Analysis

## Overview

Marimo notebooks for exploration, visualization, and analysis. Split into two phases:

- **Phase 1 (Pre-ML):** Understand the data, validate features, sanity-check for signal
- **Phase 2 (Post-E6):** Backtest deep dives, signal exploration, model analysis

## Tech Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Notebook | Marimo | Reactive, git-friendly, reproducible |
| Visualizations | Plotly | Interactive, good for exploration |
| Data access | Direct SQLite | Simple, no extra infrastructure |
| Data manipulation | pandas | Standard, well-supported |

---

## Directory Structure

```
notebooks/
├── pyproject.toml           # Python dependencies
├── utils/
│   └── db.py                # Shared database connection + helpers
├── 01_data_overview.py      # Phase 1
├── 02_channel_analysis.py   # Phase 1
├── 03_feature_analysis.py   # Phase 1
├── 04_signal_validation.py  # Phase 1
├── 05_ticker_analysis.py    # Phase 2
├── 06_time_series.py        # Phase 2
├── 07_backtest.py           # Phase 2
└── 08_signal_exploration.py # Phase 2
```

---

## E7.1: Environment Setup

### utils/db.py

```python
import os
import sqlite3
from pathlib import Path
import pandas as pd

def get_project_root() -> Path:
    """Find project root by looking for known markers."""
    current = Path(__file__).resolve().parent
    markers = ['.git', 'pyproject.toml', 'package.json']

    while current != current.parent:
        for marker in markers:
            if (current / marker).exists():
                return current
        current = current.parent

    return Path(__file__).resolve().parent.parent

def get_db_path() -> str:
    """Get database path with environment variable override."""
    if env_path := os.environ.get('ALPHA_DB_PATH'):
        return env_path
    return str(get_project_root() / 'data' / 'alpha.db')

def get_connection():
    """Get database connection."""
    db_path = get_db_path()
    if not Path(db_path).exists():
        raise FileNotFoundError(f"Database not found at {db_path}")
    return sqlite3.connect(db_path)

def query_df(sql: str, params=None) -> pd.DataFrame:
    """Run SQL query and return DataFrame."""
    with get_connection() as conn:
        return pd.read_sql(sql, conn, params=params)

# Common queries
def get_channels():
    return query_df("SELECT * FROM channels ORDER BY name")

def get_mentions(days: int = None):
    if days:
        return query_df("""
            SELECT * FROM mentions
            WHERE mention_date > date('now', ?)
        """, [f'-{days} days'])
    return query_df("SELECT * FROM mentions")

def get_outcomes(window_days: int = 30):
    return query_df("""
        SELECT * FROM outcomes WHERE window_days = ?
    """, [window_days])

def get_channel_features(date: str = None):
    if date:
        return query_df("""
            SELECT * FROM channel_features WHERE date = ?
        """, [date])
    return query_df("SELECT * FROM channel_features ORDER BY date DESC")

def get_prediction_features():
    return query_df("SELECT * FROM prediction_features")
```

### Dependencies (pyproject.toml)

```toml
[project]
name = "alpha-notebooks"
version = "0.1.0"
dependencies = [
    "marimo>=0.9.0",
    "pandas>=2.0.0",
    "plotly>=5.18.0",
    "numpy>=1.24.0",
]

[project.optional-dependencies]
dev = ["ruff", "pytest"]
```

---

# Phase 1: Exploratory Notebooks (Pre-ML)

## E7.2: Data Overview (`01_data_overview.py`)

**Purpose:** Answer "What do we have?" - volume, coverage, gaps.

### Sections

#### 1. Summary Stats Panel
- Total channels, videos, mentions, unique tickers
- Date range (earliest → latest video)
- Outcomes coverage (% of mentions with validated outcomes)

#### 2. Volume Over Time
- Videos per week (line chart)
- Mentions per week (line chart)
- Cumulative growth curve

#### 3. Channel Coverage
- Table: channel name, video count, mention count, date range
- Bar chart: mentions per channel

#### 4. Ticker Coverage
- Top 20 most-mentioned tickers (bar chart)
- Unique tickers per month (line chart)
- Distribution: how many tickers have 1 mention vs 5+ vs 20+

#### 5. Data Quality Checks
- Mentions missing outcomes (count + %)
- Unknown tickers (from `unknown_tickers` table)
- Videos without transcripts
- Price data gaps (tickers in mentions but not in prices)

---

## E7.3: Channel Analysis (`02_channel_analysis.py`)

**Purpose:** Answer "Which channels are actually good?" - performance, trends, rankings.

### Sections

#### 1. Channel Leaderboard
- Table ranked by 30d hit rate
- Columns: channel name, hit rate (7d/30d/90d), total predictions, accuracy trend
- Filter by minimum prediction count

#### 2. Hit Rate Comparison
- Horizontal bar chart: all channels sorted by 30d hit rate
- Color-coded: green (>50%), yellow (40-50%), red (<40%)
- Baseline reference line

#### 3. Accuracy Over Time
- Line chart: rolling 30d hit rate per channel over time
- Dropdown to select specific channels or show top 5
- Identify improving vs declining channels

#### 4. Accuracy Trend Analysis
- Scatter plot: current hit rate (x) vs accuracy trend (y)
- Quadrants: "good & improving", "good & declining", etc.

#### 5. Channel Characteristics
- Scatter: prediction volume vs hit rate
- Scatter: avg confidence vs hit rate
- Table: sentiment bias per channel (% bullish vs bearish)

#### 6. Excess Returns by Channel
- Bar chart: average excess return per channel
- More meaningful than hit rate - shows magnitude

---

## E7.4: Feature Analysis (`03_feature_analysis.py`)

**Purpose:** Answer "Do the features make sense?" - distributions, correlations, outliers.

### Sections

#### 1. Feature Completeness
- Table: feature name, % non-null, min, max, mean, std
- Highlight features with high null rates (cold-start issues)
- Row count from `prediction_features` table

#### 2. Feature Distributions
- Histograms for key features:
  - `channel_accuracy_30d`, `channel_accuracy_trend`
  - `ticker_bullish_ratio_30d`, `ticker_mention_velocity_7d`
  - `mention_confidence`
  - `spy_return_7d`, `spy_realized_vol_20d`
- Check for skewness, outliers, unexpected ranges

#### 3. Correlation Matrix
- Heatmap: correlation between all numeric features
- Highlight strong correlations (>0.7) - potential multicollinearity
- Highlight correlations with target (`hit_30d`)

#### 4. Feature vs Outcome
- Box plots: feature distribution split by hit vs miss
- Key question: do any features visibly separate hits from misses?
- Focus on: `channel_accuracy_30d`, `mention_confidence`, `channel_ticker_hit_rate_30d`

#### 5. Cold-Start Analysis
- Distribution of `channel_sample_size`
- Hit rate for `channel_is_new=1` vs established channels
- Hit rate for `ticker_is_new=1` vs established tickers

#### 6. Temporal Patterns
- Hit rate by day of week (bar chart)
- Hit rate by day of month
- Monday/Friday effects

---

## E7.5: Signal Validation (`04_signal_validation.py`)

**Purpose:** Answer "Is there signal in the noise?" - early sanity checks before ML.

### Sections

#### 1. Baseline Hit Rates
- Overall hit rate by window (7d, 30d, 90d, 180d)
- Compare to random baseline
- Bullish vs bearish hit rates separately

#### 2. Confidence Calibration
- Bin mentions by confidence (0-0.5, 0.5-0.7, 0.7-0.85, 0.85-1.0)
- Hit rate per bin - does higher confidence → higher hit rate?
- Line chart: calibration curve

#### 3. Channel Accuracy Persistence
- Key question: does past accuracy predict future accuracy?
- Scatter: channel 30d hit rate (period 1) vs next 30d hit rate (period 2)
- Correlation coefficient

#### 4. Simple Decision Rules
- Test naive strategies:
  - "Only follow channels with >60% historical hit rate"
  - "Only follow high-confidence (>0.8) predictions"
  - "Only follow when channel+ticker combo has >50% history"
- Table: strategy, # predictions, hit rate, avg excess return

#### 5. Excess Return Distribution
- Histogram: excess returns across all validated outcomes
- Is it centered at 0? Skewed positive? Fat tails?
- Separate by sentiment (bullish vs bearish)

#### 6. Signal Strength by Feature Bucket
- Heatmap: hit rate by (confidence bucket × channel accuracy bucket)
- Identify sweet spots

---

# Phase 2: ML-Dependent Notebooks (Post-E6)

*These notebooks require trained models from E6.*

## E7.6: Ticker Analysis (`05_ticker_analysis.py`)

### Sections
- Ticker leaderboard (most mentioned, best accuracy)
- Ticker trends over time (mention velocity, sentiment shifts)
- Ticker deep dive (single ticker, all metrics, price overlay)
- Sector/industry grouping
- Co-mention clustering
- Contrarian signals (crowd wrong)

---

## E7.7: Time Series & Market Context (`06_time_series.py`)

### Sections
- System-wide activity trends
- Sentiment regime (aggregate bullish/bearish over time)
- VIX regime analysis (accuracy during different volatility)
- SPY trend analysis (accuracy during bull/bear/sideways)
- Lead/lag analysis (mentions → price moves)
- Seasonality (day of week, monthly patterns)

---

## E7.8: Backtest Deep Dive (`07_backtest.py`)

### Sections
- Strategy simulation (configurable threshold, sizing, hold period)
- Equity curve + drawdown chart
- Performance metrics (Sharpe, Sortino, Calmar, max drawdown)
- Trade analysis (all trades, best/worst, duration distribution)
- Signal quality by strength bucket
- Robustness testing (parameter sensitivity, time period stability)
- Capacity analysis (signals per month, liquidity)

---

## E7.9: Signal Exploration (`08_signal_exploration.py`)

### Sections
- Current signals dashboard (today's active signals)
- Signal attribution (SHAP values, feature importance)
- Model comparison (different models, different windows)
- Historical signal review (past signals → what happened)
- Ad-hoc query templates

---

## Implementation Notes

### Trend Pattern
For any metric, the standard trend view includes:
1. Current value
2. Time series chart (daily/weekly granularity)
3. Rolling average overlay (7d, 30d)
4. Comparison to system average

### Statistical Significance
- Minimum sample sizes noted on all metrics
- Confidence intervals where applicable
- Flag low-N warnings

### Interactivity
- Marimo reactive cells for parameter selection
- Plotly for hover details and zoom
- Dropdown selectors for channel/ticker deep dives

---

## Execution Order

```
Phase 1 (Now):
  E7.1 Setup → E7.2 Data Overview → E7.3 Channel Analysis →
  E7.4 Feature Analysis → E7.5 Signal Validation

Phase 2 (After E6):
  E7.6 Ticker Analysis → E7.7 Time Series →
  E7.8 Backtest → E7.9 Signal Exploration
```
