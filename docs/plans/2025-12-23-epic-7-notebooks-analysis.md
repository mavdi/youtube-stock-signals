# Epic 7: Notebooks & Analysis

## Overview

Jupyter notebooks for exploration, visualization, and sophisticated analysis that doesn't belong in the automated pipeline. Focus on trends over time for all metrics, not just current snapshots.

## E7.1: Environment Setup

### Directory Structure
```
notebooks/
├── utils.py                      # DB connection, common queries, viz helpers
├── 01_channel_analysis.ipynb
├── 02_ticker_analysis.ipynb
├── 03_time_series.ipynb
├── 04_backtest_deep_dive.ipynb
├── 05_signal_exploration.ipynb
└── templates/
    └── exploration_template.ipynb
```

### Dependencies
- pandas, numpy
- matplotlib, seaborn, plotly
- sqlite3 (or sqlalchemy)
- scikit-learn (for SHAP, clustering)
- jupyter

### utils.py
```python
import sqlite3
import pandas as pd

def get_db():
    return sqlite3.connect('../data/alpha.db')

def query(sql, params=None):
    with get_db() as conn:
        return pd.read_sql(sql, conn, params=params)

# Common queries
def get_channel_stats():
    return query("SELECT * FROM channel_stats ORDER BY accuracy_30d DESC")

def get_ticker_stats():
    return query("SELECT * FROM ticker_stats ORDER BY mention_count DESC")

def get_predictions(days=30):
    return query("""
        SELECT * FROM predictions
        WHERE created_at > datetime('now', ?)
    """, [f'-{days} days'])
```

---

## E7.2: Channel Analysis Notebook

### Sections

#### 1. Channel Leaderboard (Current Snapshot)
- Ranked by accuracy (30d window)
- Columns: channel, total_predictions, accuracy, avg_excess_return, hit_rate
- Filter: minimum 20 predictions for statistical significance

#### 2. Channel Trends Over Time
- Accuracy trend per channel (line chart, rolling 30d)
- Prediction volume trend (posting frequency)
- Avg confidence trend (conviction changes)
- Avg excess return trend
- Hit rate trend

#### 3. Channel Comparison
- Multi-select channels → overlay accuracy trends
- Spot improving vs declining channels

#### 4. Channel Deep Dive
- Single channel → all metrics over time
- Sentiment breakdown trends (bullish vs bearish accuracy)
- Top/bottom calls by excess return

#### 5. Channel Correlation
- Mention overlap heatmap (do channels mention same tickers?)
- Timing analysis: who leads, who follows?

#### 6. Subscriber vs Performance
- Scatter: subscriber count vs accuracy
- Trend: does accuracy change as channel grows?

---

## E7.3: Ticker Analysis Notebook

### Sections

#### 1. Ticker Leaderboard (Current Snapshot)
- Most mentioned tickers
- Accuracy by ticker (which tickers are predicted well?)
- Avg excess return by ticker

#### 2. Ticker Trends Over Time
- Mention velocity trend (spikes = something happening)
- Accuracy trend per ticker
- Avg sentiment trend (bullish → bearish shifts)
- Avg confidence trend
- Channel coverage trend (more/fewer channels talking)

#### 3. Ticker Deep Dive
- Single ticker → all metrics over time
- Which channels mention it most?
- Accuracy by channel for this ticker
- Price overlay with mention volume (visual correlation)

#### 4. Sector/Industry View
- Group tickers by sector (from Tiingo metadata)
- Sector-level mention trends
- Sector accuracy comparison

#### 5. Ticker Correlation
- Which tickers get mentioned together?
- Cluster analysis of co-mentioned tickers

#### 6. Contrarian Signals
- High bearish sentiment + positive excess return (or vice versa)
- "Crowd is wrong" opportunities

---

## E7.4: Time Series & Market Context Notebook

### Sections

#### 1. System-Wide Activity
- Total predictions per day/week trend
- Total unique tickers mentioned trend
- Active channels trend
- Overall system accuracy trend

#### 2. Sentiment Regime
- Aggregate bullish vs bearish ratio over time
- Overlay with SPY price → channels bearish before drops?
- Sentiment momentum (rate of change)

#### 3. Confidence Calibration
- High confidence predictions → do they perform better?
- Confidence vs accuracy scatter by time period
- Overconfidence/underconfidence analysis

#### 4. Market Condition Analysis
- Accuracy during different VIX regimes (low/medium/high vol)
- Accuracy during SPY trends (bull/bear/sideways)
- Best/worst market conditions for signals

#### 5. Lead/Lag Analysis
- Mention velocity spikes vs subsequent price moves
- How far ahead do mentions predict moves?
- Optimal holding period analysis

#### 6. Seasonality
- Day of week patterns (mention frequency)
- Accuracy by day of week
- Monthly patterns

---

## E7.5: Backtest Deep Dive Notebook

### Sections

#### 1. Strategy Simulation
- Configurable: signal threshold, position sizing, hold period
- Equity curve visualization
- Drawdown chart
- Compare vs SPY buy-and-hold

#### 2. Performance Metrics
- Sharpe, Sortino, Calmar ratios
- Max drawdown, avg drawdown, recovery time
- Win rate, avg win, avg loss, profit factor
- Monthly/yearly returns table

#### 3. Trade Analysis
- All trades table with entry/exit/return
- Best/worst trades deep dive
- Trade duration distribution
- P&L by month heatmap

#### 4. Signal Quality Analysis
- Returns by signal strength bucket
- Diminishing returns? (top signals vs marginal)
- False positive analysis (losing trade patterns)

#### 5. Robustness Testing
- Parameter sensitivity (vary threshold, hold period)
- Time period stability (2023 AND 2024?)
- Sector exposure over time

#### 6. Capacity Analysis
- Signals per month
- Scalability with real capital
- Liquidity constraints (small vs large caps)

---

## E7.6: Signal Exploration Notebook

### Sections

#### 1. Current Signals Dashboard
- Today's active signals with all features
- Ranked by model confidence
- Channel sources for each signal

#### 2. Signal Attribution
- Which features drive predictions?
- SHAP values / feature importance per signal
- "Why is this a buy signal?" explainability

#### 3. Model Comparison
- Side-by-side: different models, different windows
- Agreement/disagreement analysis
- Ensemble opportunities

#### 4. Historical Signal Review
- Past signals → what happened?
- Filter by outcome (hits vs misses)
- Pattern discovery in failures

#### 5. Ad-hoc Query Templates
Parameterized cells for quick analysis:
- "All signals for [TICKER] in last 30 days"
- "Channels bullish on [SECTOR] right now"
- "Accuracy for predictions during [VIX > 25]"

---

## E7.7: Exploration Template

Blank notebook with:
- DB connection boilerplate
- Common query functions pre-loaded
- Visualization helpers (charts, tables)
- Copy and modify for one-off investigations

```python
# Template header
from utils import query, get_db
import pandas as pd
import matplotlib.pyplot as plt
import seaborn as sns

# Your exploration starts here...
```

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
- Use ipywidgets for parameter selection
- Plotly for hover details
- Dropdown selectors for channel/ticker deep dives
