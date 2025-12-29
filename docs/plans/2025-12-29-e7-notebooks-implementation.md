# E7 Phase 1: Exploratory Notebooks Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build 4 Marimo notebooks for data exploration, channel analysis, feature validation, and signal sanity checks.

**Architecture:** Python notebooks reading directly from SQLite database via shared utility module. Each notebook is self-contained with Plotly visualizations.

**Tech Stack:** Marimo, pandas, plotly, sqlite3

---

## Task 1: Create Notebooks Directory Structure

**Files:**
- Create: `notebooks/pyproject.toml`
- Create: `notebooks/utils/__init__.py`
- Create: `notebooks/utils/db.py`

**Step 1: Create notebooks directory**

```bash
mkdir -p notebooks/utils
```

**Step 2: Create pyproject.toml**

Create `notebooks/pyproject.toml`:

```toml
[project]
name = "alpha-notebooks"
version = "0.1.0"
requires-python = ">=3.10"
dependencies = [
    "marimo>=0.9.0",
    "pandas>=2.0.0",
    "plotly>=5.18.0",
    "numpy>=1.24.0",
]

[project.optional-dependencies]
dev = ["ruff", "pytest"]

[tool.ruff]
line-length = 100
```

**Step 3: Create utils/__init__.py**

Create `notebooks/utils/__init__.py`:

```python
from .db import get_connection, query_df
from .db import get_channels, get_videos, get_mentions, get_outcomes
from .db import get_channel_features, get_prediction_features

__all__ = [
    "get_connection",
    "query_df",
    "get_channels",
    "get_videos",
    "get_mentions",
    "get_outcomes",
    "get_channel_features",
    "get_prediction_features",
]
```

**Step 4: Create utils/db.py**

Create `notebooks/utils/db.py`:

```python
"""Database utilities for Alpha notebooks."""

import os
import sqlite3
from pathlib import Path

import pandas as pd


def get_project_root() -> Path:
    """Find project root by looking for known markers."""
    current = Path(__file__).resolve().parent
    markers = [".git", "pyproject.toml", "package.json"]

    while current != current.parent:
        for marker in markers:
            if (current / marker).exists():
                return current
        current = current.parent

    return Path(__file__).resolve().parent.parent


def get_db_path() -> str:
    """Get database path with environment variable override."""
    if env_path := os.environ.get("ALPHA_DB_PATH"):
        return env_path
    return str(get_project_root() / "data" / "alpha.db")


def get_connection() -> sqlite3.Connection:
    """Get database connection."""
    db_path = get_db_path()
    if not Path(db_path).exists():
        raise FileNotFoundError(f"Database not found at {db_path}")
    return sqlite3.connect(db_path)


def query_df(sql: str, params: list | None = None) -> pd.DataFrame:
    """Run SQL query and return DataFrame."""
    with get_connection() as conn:
        return pd.read_sql(sql, conn, params=params or [])


# Common queries
def get_channels() -> pd.DataFrame:
    """Get all channels."""
    return query_df("SELECT * FROM channels ORDER BY name")


def get_videos() -> pd.DataFrame:
    """Get all videos."""
    return query_df("""
        SELECT v.*, c.name as channel_name
        FROM videos v
        JOIN channels c ON v.channel_id = c.id
        ORDER BY v.published_at DESC
    """)


def get_mentions(days: int | None = None) -> pd.DataFrame:
    """Get mentions, optionally filtered by recency."""
    if days:
        return query_df("""
            SELECT m.*, v.channel_id, v.published_at, c.name as channel_name
            FROM mentions m
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE m.mention_date > date('now', ?)
            ORDER BY m.mention_date DESC
        """, [f"-{days} days"])
    return query_df("""
        SELECT m.*, v.channel_id, v.published_at, c.name as channel_name
        FROM mentions m
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        ORDER BY m.mention_date DESC
    """)


def get_outcomes(window_days: int = 30) -> pd.DataFrame:
    """Get outcomes for a specific window."""
    return query_df("""
        SELECT o.*, m.ticker, m.sentiment, m.confidence, v.channel_id, c.name as channel_name
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = ?
        ORDER BY o.mention_date DESC
    """, [window_days])


def get_channel_features(date: str | None = None) -> pd.DataFrame:
    """Get channel features, optionally for a specific date."""
    if date:
        return query_df("""
            SELECT cf.*, c.name as channel_name
            FROM channel_features cf
            JOIN channels c ON cf.channel_id = c.id
            WHERE cf.date = ?
        """, [date])
    return query_df("""
        SELECT cf.*, c.name as channel_name
        FROM channel_features cf
        JOIN channels c ON cf.channel_id = c.id
        ORDER BY cf.date DESC
    """)


def get_prediction_features() -> pd.DataFrame:
    """Get all prediction features for ML."""
    return query_df("""
        SELECT pf.*, c.name as channel_name
        FROM prediction_features pf
        JOIN channels c ON pf.channel_id = c.id
        ORDER BY pf.mention_date DESC
    """)
```

**Step 5: Verify database connection works**

```bash
cd notebooks && python -c "from utils import get_connection; print('DB connected:', get_connection())"
```

Expected: `DB connected: <sqlite3.Connection object at ...>`

**Step 6: Commit**

```bash
git add notebooks/
git commit -m "feat(e7): add notebooks project structure and db utilities"
```

---

## Task 2: Data Overview Notebook - Summary Stats

**Files:**
- Create: `notebooks/01_data_overview.py`

**Step 1: Create notebook with summary stats section**

Create `notebooks/01_data_overview.py`:

```python
import marimo

__generated_with = "0.9.0"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    import pandas as pd
    import plotly.express as px
    import plotly.graph_objects as go
    from utils import query_df
    return mo, pd, px, go, query_df


@app.cell
def _(mo):
    mo.md("# Data Overview")
    return


@app.cell
def _(mo):
    mo.md("## Summary Statistics")
    return


@app.cell
def _(query_df, mo):
    # Get counts
    stats = {
        "Channels": query_df("SELECT COUNT(*) as n FROM channels").iloc[0]["n"],
        "Videos": query_df("SELECT COUNT(*) as n FROM videos").iloc[0]["n"],
        "Mentions": query_df("SELECT COUNT(*) as n FROM mentions").iloc[0]["n"],
        "Unique Tickers": query_df("SELECT COUNT(DISTINCT ticker) as n FROM mentions").iloc[0]["n"],
        "Outcomes": query_df("SELECT COUNT(*) as n FROM outcomes").iloc[0]["n"],
        "Prediction Features": query_df("SELECT COUNT(*) as n FROM prediction_features").iloc[0]["n"],
    }

    # Date range
    date_range = query_df("""
        SELECT
            MIN(date(published_at)) as earliest,
            MAX(date(published_at)) as latest
        FROM videos
    """).iloc[0]

    # Outcome coverage
    mentions_with_outcomes = query_df("""
        SELECT COUNT(DISTINCT mention_id) as n FROM outcomes
    """).iloc[0]["n"]
    total_mentions = stats["Mentions"]
    outcome_coverage = (mentions_with_outcomes / total_mentions * 100) if total_mentions > 0 else 0

    mo.md(f"""
| Metric | Value |
|--------|-------|
| Channels | {stats['Channels']:,} |
| Videos | {stats['Videos']:,} |
| Mentions | {stats['Mentions']:,} |
| Unique Tickers | {stats['Unique Tickers']:,} |
| Outcomes | {stats['Outcomes']:,} |
| Prediction Features | {stats['Prediction Features']:,} |
| Date Range | {date_range['earliest']} → {date_range['latest']} |
| Outcome Coverage | {outcome_coverage:.1f}% |
""")
    return stats, date_range, outcome_coverage


if __name__ == "__main__":
    app.run()
```

**Step 2: Verify notebook runs**

```bash
cd notebooks && marimo run 01_data_overview.py
```

Expected: Browser opens with summary stats table displayed.

**Step 3: Commit**

```bash
git add notebooks/01_data_overview.py
git commit -m "feat(e7): add data overview notebook with summary stats"
```

---

## Task 3: Data Overview - Volume Over Time

**Files:**
- Modify: `notebooks/01_data_overview.py`

**Step 1: Add volume over time section**

Add these cells after the summary stats cell in `notebooks/01_data_overview.py`:

```python
@app.cell
def _(mo):
    mo.md("## Volume Over Time")
    return


@app.cell
def _(query_df, px):
    # Videos per week
    videos_per_week = query_df("""
        SELECT
            strftime('%Y-%W', published_at) as week,
            COUNT(*) as video_count
        FROM videos
        GROUP BY week
        ORDER BY week
    """)

    fig_videos = px.line(
        videos_per_week,
        x="week",
        y="video_count",
        title="Videos per Week",
        labels={"week": "Week", "video_count": "Videos"}
    )
    fig_videos.update_layout(xaxis_tickangle=-45)
    fig_videos
    return videos_per_week, fig_videos


@app.cell
def _(query_df, px):
    # Mentions per week
    mentions_per_week = query_df("""
        SELECT
            strftime('%Y-%W', mention_date) as week,
            COUNT(*) as mention_count
        FROM mentions
        WHERE mention_date IS NOT NULL
        GROUP BY week
        ORDER BY week
    """)

    fig_mentions = px.line(
        mentions_per_week,
        x="week",
        y="mention_count",
        title="Mentions per Week",
        labels={"week": "Week", "mention_count": "Mentions"}
    )
    fig_mentions.update_layout(xaxis_tickangle=-45)
    fig_mentions
    return mentions_per_week, fig_mentions


@app.cell
def _(query_df, px):
    # Cumulative growth
    cumulative = query_df("""
        SELECT
            date(published_at) as date,
            COUNT(*) as daily_videos,
            SUM(COUNT(*)) OVER (ORDER BY date(published_at)) as cumulative_videos
        FROM videos
        GROUP BY date(published_at)
        ORDER BY date
    """)

    fig_cumulative = px.line(
        cumulative,
        x="date",
        y="cumulative_videos",
        title="Cumulative Video Count",
        labels={"date": "Date", "cumulative_videos": "Total Videos"}
    )
    fig_cumulative
    return cumulative, fig_cumulative
```

**Step 2: Verify charts render**

```bash
cd notebooks && marimo run 01_data_overview.py
```

Expected: Three line charts showing videos/week, mentions/week, and cumulative growth.

**Step 3: Commit**

```bash
git add notebooks/01_data_overview.py
git commit -m "feat(e7): add volume over time charts to data overview"
```

---

## Task 4: Data Overview - Coverage Tables

**Files:**
- Modify: `notebooks/01_data_overview.py`

**Step 1: Add channel and ticker coverage sections**

Add these cells to `notebooks/01_data_overview.py`:

```python
@app.cell
def _(mo):
    mo.md("## Channel Coverage")
    return


@app.cell
def _(query_df, mo):
    channel_coverage = query_df("""
        SELECT
            c.name as channel,
            COUNT(DISTINCT v.id) as videos,
            COUNT(m.id) as mentions,
            MIN(date(v.published_at)) as first_video,
            MAX(date(v.published_at)) as last_video
        FROM channels c
        LEFT JOIN videos v ON c.id = v.channel_id
        LEFT JOIN mentions m ON v.id = m.video_id
        GROUP BY c.id, c.name
        ORDER BY mentions DESC
    """)

    mo.ui.table(channel_coverage)
    return channel_coverage,


@app.cell
def _(channel_coverage, px):
    fig_channel_mentions = px.bar(
        channel_coverage.head(20),
        x="channel",
        y="mentions",
        title="Mentions by Channel (Top 20)",
        labels={"channel": "Channel", "mentions": "Mentions"}
    )
    fig_channel_mentions.update_layout(xaxis_tickangle=-45)
    fig_channel_mentions
    return fig_channel_mentions,


@app.cell
def _(mo):
    mo.md("## Ticker Coverage")
    return


@app.cell
def _(query_df, px):
    top_tickers = query_df("""
        SELECT
            ticker,
            COUNT(*) as mentions
        FROM mentions
        GROUP BY ticker
        ORDER BY mentions DESC
        LIMIT 20
    """)

    fig_tickers = px.bar(
        top_tickers,
        x="ticker",
        y="mentions",
        title="Top 20 Most Mentioned Tickers",
        labels={"ticker": "Ticker", "mentions": "Mentions"}
    )
    fig_tickers
    return top_tickers, fig_tickers


@app.cell
def _(query_df, px):
    # Ticker distribution (how many tickers have X mentions)
    ticker_dist = query_df("""
        WITH ticker_counts AS (
            SELECT ticker, COUNT(*) as cnt FROM mentions GROUP BY ticker
        )
        SELECT
            CASE
                WHEN cnt = 1 THEN '1'
                WHEN cnt BETWEEN 2 AND 5 THEN '2-5'
                WHEN cnt BETWEEN 6 AND 10 THEN '6-10'
                WHEN cnt BETWEEN 11 AND 20 THEN '11-20'
                ELSE '20+'
            END as mention_bucket,
            COUNT(*) as ticker_count
        FROM ticker_counts
        GROUP BY mention_bucket
        ORDER BY
            CASE mention_bucket
                WHEN '1' THEN 1
                WHEN '2-5' THEN 2
                WHEN '6-10' THEN 3
                WHEN '11-20' THEN 4
                ELSE 5
            END
    """)

    fig_dist = px.bar(
        ticker_dist,
        x="mention_bucket",
        y="ticker_count",
        title="Ticker Distribution by Mention Count",
        labels={"mention_bucket": "Mentions", "ticker_count": "Number of Tickers"}
    )
    fig_dist
    return ticker_dist, fig_dist


@app.cell
def _(query_df, px):
    # Unique tickers per month
    tickers_per_month = query_df("""
        SELECT
            strftime('%Y-%m', mention_date) as month,
            COUNT(DISTINCT ticker) as unique_tickers
        FROM mentions
        WHERE mention_date IS NOT NULL
        GROUP BY month
        ORDER BY month
    """)

    fig_monthly_tickers = px.line(
        tickers_per_month,
        x="month",
        y="unique_tickers",
        title="Unique Tickers per Month",
        labels={"month": "Month", "unique_tickers": "Unique Tickers"}
    )
    fig_monthly_tickers
    return tickers_per_month, fig_monthly_tickers
```

**Step 2: Verify tables and charts**

```bash
cd notebooks && marimo run 01_data_overview.py
```

Expected: Channel coverage table, channel mentions bar chart, top tickers bar chart, ticker distribution, and unique tickers per month.

**Step 3: Commit**

```bash
git add notebooks/01_data_overview.py
git commit -m "feat(e7): add channel and ticker coverage to data overview"
```

---

## Task 5: Data Overview - Data Quality Checks

**Files:**
- Modify: `notebooks/01_data_overview.py`

**Step 1: Add data quality section**

Add these cells to `notebooks/01_data_overview.py`:

```python
@app.cell
def _(mo):
    mo.md("## Data Quality Checks")
    return


@app.cell
def _(query_df, mo):
    # Mentions missing outcomes
    mentions_without_outcomes = query_df("""
        SELECT COUNT(*) as n
        FROM mentions m
        WHERE NOT EXISTS (
            SELECT 1 FROM outcomes o WHERE o.mention_id = m.id
        )
    """).iloc[0]["n"]

    total_mentions = query_df("SELECT COUNT(*) as n FROM mentions").iloc[0]["n"]
    missing_pct = (mentions_without_outcomes / total_mentions * 100) if total_mentions > 0 else 0

    # Videos without transcripts
    videos_no_transcript = query_df("""
        SELECT COUNT(*) as n FROM videos WHERE transcript IS NULL OR transcript = ''
    """).iloc[0]["n"]
    total_videos = query_df("SELECT COUNT(*) as n FROM videos").iloc[0]["n"]

    # Unknown tickers
    unknown_tickers = query_df("""
        SELECT COUNT(*) as n FROM unknown_tickers WHERE resolved = 0
    """).iloc[0]["n"]

    # Price data gaps
    tickers_missing_prices = query_df("""
        SELECT COUNT(DISTINCT m.ticker) as n
        FROM mentions m
        WHERE NOT EXISTS (
            SELECT 1 FROM prices p WHERE p.ticker = m.ticker
        )
    """).iloc[0]["n"]

    mo.md(f"""
| Check | Count | Percentage |
|-------|-------|------------|
| Mentions without outcomes | {mentions_without_outcomes:,} | {missing_pct:.1f}% |
| Videos without transcripts | {videos_no_transcript:,} | {(videos_no_transcript/total_videos*100) if total_videos > 0 else 0:.1f}% |
| Unresolved unknown tickers | {unknown_tickers:,} | - |
| Tickers missing price data | {tickers_missing_prices:,} | - |
""")
    return


@app.cell
def _(query_df, mo):
    # Show unknown tickers if any
    unknown = query_df("""
        SELECT ticker, occurrences, first_seen_at
        FROM unknown_tickers
        WHERE resolved = 0
        ORDER BY occurrences DESC
        LIMIT 20
    """)

    if len(unknown) > 0:
        mo.md("### Top Unknown Tickers")
    return unknown,


@app.cell
def _(unknown, mo):
    if len(unknown) > 0:
        mo.ui.table(unknown)
    return
```

**Step 2: Verify quality checks display**

```bash
cd notebooks && marimo run 01_data_overview.py
```

Expected: Data quality table with counts and percentages, plus unknown tickers table if any exist.

**Step 3: Commit**

```bash
git add notebooks/01_data_overview.py
git commit -m "feat(e7): add data quality checks to data overview"
```

---

## Task 6: Channel Analysis Notebook - Leaderboard

**Files:**
- Create: `notebooks/02_channel_analysis.py`

**Step 1: Create notebook with leaderboard**

Create `notebooks/02_channel_analysis.py`:

```python
import marimo

__generated_with = "0.9.0"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    import pandas as pd
    import plotly.express as px
    import plotly.graph_objects as go
    from utils import query_df
    return mo, pd, px, go, query_df


@app.cell
def _(mo):
    mo.md("# Channel Analysis")
    return


@app.cell
def _(mo):
    mo.md("## Channel Leaderboard")
    return


@app.cell
def _(mo):
    min_predictions = mo.ui.slider(
        start=5,
        stop=100,
        value=20,
        label="Minimum predictions"
    )
    min_predictions
    return min_predictions,


@app.cell
def _(query_df, min_predictions, mo):
    leaderboard = query_df("""
        WITH channel_outcomes AS (
            SELECT
                c.id as channel_id,
                c.name as channel,
                o.window_days,
                COUNT(*) as predictions,
                SUM(o.hit) as hits,
                AVG(o.excess_return) as avg_excess_return
            FROM outcomes o
            JOIN mentions m ON o.mention_id = m.id
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE o.status = 'validated'
            GROUP BY c.id, c.name, o.window_days
        )
        SELECT
            channel,
            MAX(CASE WHEN window_days = 7 THEN ROUND(hits * 100.0 / predictions, 1) END) as hit_rate_7d,
            MAX(CASE WHEN window_days = 30 THEN ROUND(hits * 100.0 / predictions, 1) END) as hit_rate_30d,
            MAX(CASE WHEN window_days = 90 THEN ROUND(hits * 100.0 / predictions, 1) END) as hit_rate_90d,
            MAX(CASE WHEN window_days = 30 THEN predictions END) as predictions_30d,
            MAX(CASE WHEN window_days = 30 THEN ROUND(avg_excess_return * 100, 2) END) as avg_excess_pct
        FROM channel_outcomes
        GROUP BY channel_id, channel
        HAVING MAX(CASE WHEN window_days = 30 THEN predictions END) >= ?
        ORDER BY hit_rate_30d DESC
    """, [min_predictions.value])

    mo.ui.table(leaderboard)
    return leaderboard,


if __name__ == "__main__":
    app.run()
```

**Step 2: Verify leaderboard displays**

```bash
cd notebooks && marimo run 02_channel_analysis.py
```

Expected: Interactive table with slider to filter by minimum predictions.

**Step 3: Commit**

```bash
git add notebooks/02_channel_analysis.py
git commit -m "feat(e7): add channel analysis notebook with leaderboard"
```

---

## Task 7: Channel Analysis - Hit Rate Comparison

**Files:**
- Modify: `notebooks/02_channel_analysis.py`

**Step 1: Add hit rate comparison chart**

Add these cells to `notebooks/02_channel_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Hit Rate Comparison")
    return


@app.cell
def _(query_df, min_predictions, px):
    hit_rates = query_df("""
        SELECT
            c.name as channel,
            COUNT(*) as predictions,
            SUM(o.hit) as hits,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY c.id, c.name
        HAVING COUNT(*) >= ?
        ORDER BY hit_rate DESC
    """, [min_predictions.value])

    # Color by performance
    hit_rates["color"] = hit_rates["hit_rate"].apply(
        lambda x: "green" if x > 50 else ("yellow" if x >= 40 else "red")
    )

    fig = px.bar(
        hit_rates,
        y="channel",
        x="hit_rate",
        orientation="h",
        title="30-Day Hit Rate by Channel",
        labels={"channel": "Channel", "hit_rate": "Hit Rate (%)"},
        color="color",
        color_discrete_map={"green": "#2ecc71", "yellow": "#f1c40f", "red": "#e74c3c"}
    )

    # Add 50% baseline
    fig.add_vline(x=50, line_dash="dash", line_color="gray", annotation_text="50%")
    fig.update_layout(showlegend=False, height=max(400, len(hit_rates) * 30))
    fig
    return hit_rates, fig
```

**Step 2: Verify chart renders**

```bash
cd notebooks && marimo run 02_channel_analysis.py
```

Expected: Horizontal bar chart with color-coded hit rates and 50% baseline.

**Step 3: Commit**

```bash
git add notebooks/02_channel_analysis.py
git commit -m "feat(e7): add hit rate comparison chart"
```

---

## Task 8: Channel Analysis - Accuracy Over Time

**Files:**
- Modify: `notebooks/02_channel_analysis.py`

**Step 1: Add accuracy over time section**

Add these cells to `notebooks/02_channel_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Accuracy Over Time")
    return


@app.cell
def _(query_df, mo):
    # Get channels for dropdown
    channels_list = query_df("""
        SELECT DISTINCT c.name
        FROM channels c
        JOIN videos v ON c.id = v.channel_id
        JOIN mentions m ON v.id = m.video_id
        JOIN outcomes o ON m.id = o.mention_id
        WHERE o.window_days = 30
        GROUP BY c.id
        HAVING COUNT(*) >= 10
        ORDER BY c.name
    """)["name"].tolist()

    channel_selector = mo.ui.multiselect(
        options=channels_list,
        value=channels_list[:3] if len(channels_list) >= 3 else channels_list,
        label="Select channels"
    )
    channel_selector
    return channels_list, channel_selector


@app.cell
def _(query_df, channel_selector, px):
    if not channel_selector.value:
        px.line(title="Select channels to compare")
    else:
        placeholders = ",".join(["?" for _ in channel_selector.value])
        accuracy_over_time = query_df(f"""
            SELECT
                c.name as channel,
                strftime('%Y-%m', o.mention_date) as month,
                COUNT(*) as predictions,
                SUM(o.hit) as hits,
                ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
            FROM outcomes o
            JOIN mentions m ON o.mention_id = m.id
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE o.window_days = 30
              AND o.status = 'validated'
              AND c.name IN ({placeholders})
            GROUP BY c.id, c.name, month
            HAVING COUNT(*) >= 3
            ORDER BY month
        """, list(channel_selector.value))

        fig = px.line(
            accuracy_over_time,
            x="month",
            y="hit_rate",
            color="channel",
            title="30-Day Hit Rate Over Time",
            labels={"month": "Month", "hit_rate": "Hit Rate (%)", "channel": "Channel"}
        )
        fig.add_hline(y=50, line_dash="dash", line_color="gray")
        fig
    return


@app.cell
def _(mo):
    mo.md("## Accuracy Trend Analysis")
    return


@app.cell
def _(query_df, px, min_predictions):
    # Get accuracy trend (current vs previous period)
    trend_data = query_df("""
        WITH recent AS (
            SELECT
                c.id as channel_id,
                c.name as channel,
                ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as recent_hit_rate
            FROM outcomes o
            JOIN mentions m ON o.mention_id = m.id
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE o.window_days = 30
              AND o.status = 'validated'
              AND o.mention_date > date('now', '-60 days')
            GROUP BY c.id, c.name
            HAVING COUNT(*) >= 5
        ),
        prior AS (
            SELECT
                c.id as channel_id,
                ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as prior_hit_rate
            FROM outcomes o
            JOIN mentions m ON o.mention_id = m.id
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE o.window_days = 30
              AND o.status = 'validated'
              AND o.mention_date BETWEEN date('now', '-120 days') AND date('now', '-60 days')
            GROUP BY c.id
            HAVING COUNT(*) >= 5
        )
        SELECT
            r.channel,
            r.recent_hit_rate as current_hit_rate,
            p.prior_hit_rate,
            r.recent_hit_rate - p.prior_hit_rate as trend
        FROM recent r
        JOIN prior p ON r.channel_id = p.channel_id
    """)

    if len(trend_data) > 0:
        fig = px.scatter(
            trend_data,
            x="current_hit_rate",
            y="trend",
            text="channel",
            title="Current Hit Rate vs Trend (Recent 60d vs Prior 60d)",
            labels={
                "current_hit_rate": "Current Hit Rate (%)",
                "trend": "Trend (pp change)"
            }
        )
        fig.add_hline(y=0, line_dash="dash", line_color="gray")
        fig.add_vline(x=50, line_dash="dash", line_color="gray")
        fig.update_traces(textposition="top center")

        # Add quadrant labels
        fig.add_annotation(x=75, y=10, text="Good & Improving", showarrow=False, font=dict(color="green"))
        fig.add_annotation(x=75, y=-10, text="Good & Declining", showarrow=False, font=dict(color="orange"))
        fig.add_annotation(x=25, y=10, text="Bad & Improving", showarrow=False, font=dict(color="blue"))
        fig.add_annotation(x=25, y=-10, text="Bad & Declining", showarrow=False, font=dict(color="red"))
        fig
    return trend_data,
```

**Step 2: Verify time series and trend scatter work**

```bash
cd notebooks && marimo run 02_channel_analysis.py
```

Expected: Multi-select dropdown, line chart of accuracy over time, and quadrant scatter plot.

**Step 3: Commit**

```bash
git add notebooks/02_channel_analysis.py
git commit -m "feat(e7): add accuracy over time and trend analysis"
```

---

## Task 9: Channel Analysis - Characteristics & Returns

**Files:**
- Modify: `notebooks/02_channel_analysis.py`

**Step 1: Add channel characteristics and returns sections**

Add these cells to `notebooks/02_channel_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Channel Characteristics")
    return


@app.cell
def _(query_df, px):
    # Volume vs hit rate
    volume_vs_accuracy = query_df("""
        SELECT
            c.name as channel,
            COUNT(*) as predictions,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY c.id, c.name
        HAVING COUNT(*) >= 10
    """)

    fig = px.scatter(
        volume_vs_accuracy,
        x="predictions",
        y="hit_rate",
        text="channel",
        title="Prediction Volume vs Hit Rate",
        labels={"predictions": "Total Predictions", "hit_rate": "Hit Rate (%)"}
    )
    fig.add_hline(y=50, line_dash="dash", line_color="gray")
    fig.update_traces(textposition="top center")
    fig
    return volume_vs_accuracy,


@app.cell
def _(query_df, px):
    # Confidence vs hit rate
    confidence_vs_accuracy = query_df("""
        SELECT
            c.name as channel,
            ROUND(AVG(m.confidence), 2) as avg_confidence,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY c.id, c.name
        HAVING COUNT(*) >= 10
    """)

    fig = px.scatter(
        confidence_vs_accuracy,
        x="avg_confidence",
        y="hit_rate",
        text="channel",
        title="Average Confidence vs Hit Rate",
        labels={"avg_confidence": "Avg Confidence", "hit_rate": "Hit Rate (%)"}
    )
    fig.add_hline(y=50, line_dash="dash", line_color="gray")
    fig.update_traces(textposition="top center")
    fig
    return confidence_vs_accuracy,


@app.cell
def _(query_df, mo):
    # Sentiment bias
    sentiment_bias = query_df("""
        SELECT
            c.name as channel,
            COUNT(*) as total,
            SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) as bullish,
            ROUND(SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) * 100.0 / COUNT(*), 1) as bullish_pct
        FROM mentions m
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        GROUP BY c.id, c.name
        HAVING COUNT(*) >= 10
        ORDER BY bullish_pct DESC
    """)

    mo.ui.table(sentiment_bias)
    return sentiment_bias,


@app.cell
def _(mo):
    mo.md("## Excess Returns by Channel")
    return


@app.cell
def _(query_df, px, min_predictions):
    excess_returns = query_df("""
        SELECT
            c.name as channel,
            COUNT(*) as predictions,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY c.id, c.name
        HAVING COUNT(*) >= ?
        ORDER BY avg_excess_pct DESC
    """, [min_predictions.value])

    fig = px.bar(
        excess_returns,
        y="channel",
        x="avg_excess_pct",
        orientation="h",
        title="Average Excess Return by Channel (30d)",
        labels={"channel": "Channel", "avg_excess_pct": "Avg Excess Return (%)"},
        color="avg_excess_pct",
        color_continuous_scale=["red", "yellow", "green"]
    )
    fig.add_vline(x=0, line_dash="dash", line_color="gray")
    fig.update_layout(height=max(400, len(excess_returns) * 30))
    fig
    return excess_returns,
```

**Step 2: Verify characteristics and returns sections**

```bash
cd notebooks && marimo run 02_channel_analysis.py
```

Expected: Scatter plots for volume/confidence vs accuracy, sentiment bias table, and excess returns bar chart.

**Step 3: Commit**

```bash
git add notebooks/02_channel_analysis.py
git commit -m "feat(e7): add channel characteristics and excess returns"
```

---

## Task 10: Feature Analysis Notebook - Completeness

**Files:**
- Create: `notebooks/03_feature_analysis.py`

**Step 1: Create notebook with feature completeness**

Create `notebooks/03_feature_analysis.py`:

```python
import marimo

__generated_with = "0.9.0"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    import pandas as pd
    import numpy as np
    import plotly.express as px
    import plotly.graph_objects as go
    from utils import query_df, get_prediction_features
    return mo, pd, np, px, go, query_df, get_prediction_features


@app.cell
def _(mo):
    mo.md("# Feature Analysis")
    return


@app.cell
def _(mo):
    mo.md("## Feature Completeness")
    return


@app.cell
def _(get_prediction_features, pd, mo):
    features_df = get_prediction_features()

    # Calculate stats for each feature column
    feature_cols = [c for c in features_df.columns if c not in [
        'mention_id', 'ticker', 'channel_id', 'mention_date',
        'channel_name', 'mention_sentiment', 'features_built_at'
    ]]

    stats = []
    for col in feature_cols:
        non_null = features_df[col].notna().sum()
        total = len(features_df)
        stats.append({
            "feature": col,
            "non_null": non_null,
            "pct_complete": round(non_null / total * 100, 1) if total > 0 else 0,
            "min": round(features_df[col].min(), 4) if pd.api.types.is_numeric_dtype(features_df[col]) else None,
            "max": round(features_df[col].max(), 4) if pd.api.types.is_numeric_dtype(features_df[col]) else None,
            "mean": round(features_df[col].mean(), 4) if pd.api.types.is_numeric_dtype(features_df[col]) else None,
            "std": round(features_df[col].std(), 4) if pd.api.types.is_numeric_dtype(features_df[col]) else None,
        })

    stats_df = pd.DataFrame(stats).sort_values("pct_complete", ascending=True)

    mo.md(f"**Total rows in prediction_features:** {len(features_df):,}")
    return features_df, feature_cols, stats_df


@app.cell
def _(stats_df, mo):
    mo.ui.table(stats_df)
    return


@app.cell
def _(stats_df, px):
    # Highlight low completeness
    fig = px.bar(
        stats_df[stats_df["pct_complete"] < 100],
        y="feature",
        x="pct_complete",
        orientation="h",
        title="Feature Completeness (showing < 100%)",
        labels={"feature": "Feature", "pct_complete": "% Complete"},
        color="pct_complete",
        color_continuous_scale=["red", "yellow", "green"]
    )
    fig.update_layout(height=max(400, len(stats_df) * 20))
    fig
    return


if __name__ == "__main__":
    app.run()
```

**Step 2: Verify feature completeness displays**

```bash
cd notebooks && marimo run 03_feature_analysis.py
```

Expected: Table with feature statistics and bar chart showing incomplete features.

**Step 3: Commit**

```bash
git add notebooks/03_feature_analysis.py
git commit -m "feat(e7): add feature analysis notebook with completeness stats"
```

---

## Task 11: Feature Analysis - Distributions

**Files:**
- Modify: `notebooks/03_feature_analysis.py`

**Step 1: Add feature distributions section**

Add these cells to `notebooks/03_feature_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Feature Distributions")
    return


@app.cell
def _(features_df, px, mo):
    # Key features to visualize
    key_features = [
        "channel_accuracy_30d",
        "channel_accuracy_trend",
        "ticker_bullish_ratio_30d",
        "ticker_mention_velocity_7d",
        "mention_confidence",
        "spy_return_7d",
        "spy_realized_vol_20d"
    ]

    mo.md("### Channel Accuracy (30d)")
    return key_features,


@app.cell
def _(features_df, px):
    if "channel_accuracy_30d" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["channel_accuracy_30d"].notna()],
            x="channel_accuracy_30d",
            nbins=30,
            title="Distribution: channel_accuracy_30d"
        )
        fig
    return


@app.cell
def _(mo):
    mo.md("### Channel Accuracy Trend")
    return


@app.cell
def _(features_df, px):
    if "channel_accuracy_trend" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["channel_accuracy_trend"].notna()],
            x="channel_accuracy_trend",
            nbins=30,
            title="Distribution: channel_accuracy_trend"
        )
        fig
    return


@app.cell
def _(mo):
    mo.md("### Mention Confidence")
    return


@app.cell
def _(features_df, px):
    if "mention_confidence" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["mention_confidence"].notna()],
            x="mention_confidence",
            nbins=30,
            title="Distribution: mention_confidence"
        )
        fig
    return


@app.cell
def _(mo):
    mo.md("### Ticker Bullish Ratio (30d)")
    return


@app.cell
def _(features_df, px):
    if "ticker_bullish_ratio_30d" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["ticker_bullish_ratio_30d"].notna()],
            x="ticker_bullish_ratio_30d",
            nbins=30,
            title="Distribution: ticker_bullish_ratio_30d"
        )
        fig
    return


@app.cell
def _(mo):
    mo.md("### SPY Return (7d)")
    return


@app.cell
def _(features_df, px):
    if "spy_return_7d" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["spy_return_7d"].notna()],
            x="spy_return_7d",
            nbins=30,
            title="Distribution: spy_return_7d"
        )
        fig
    return
```

**Step 2: Verify histograms render**

```bash
cd notebooks && marimo run 03_feature_analysis.py
```

Expected: Histograms for key features.

**Step 3: Commit**

```bash
git add notebooks/03_feature_analysis.py
git commit -m "feat(e7): add feature distribution histograms"
```

---

## Task 12: Feature Analysis - Correlations

**Files:**
- Modify: `notebooks/03_feature_analysis.py`

**Step 1: Add correlation matrix**

Add these cells to `notebooks/03_feature_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Correlation Matrix")
    return


@app.cell
def _(features_df, px, np, pd):
    # Select numeric columns for correlation
    numeric_cols = [
        "channel_accuracy_7d", "channel_accuracy_30d", "channel_accuracy_90d",
        "channel_accuracy_trend", "channel_velocity_trend",
        "channel_avg_confidence_30d", "channel_videos_30d",
        "ticker_bullish_ratio_30d", "ticker_mention_velocity_7d",
        "ticker_weighted_confidence_30d", "ticker_hit_rate_30d",
        "mention_confidence",
        "channel_ticker_hit_rate_30d",
        "spy_return_7d", "spy_realized_vol_20d",
        "hit_30d"  # Target
    ]

    # Filter to columns that exist
    available_cols = [c for c in numeric_cols if c in features_df.columns]

    # Calculate correlation matrix
    corr_df = features_df[available_cols].corr()

    fig = px.imshow(
        corr_df,
        text_auto=".2f",
        title="Feature Correlation Matrix",
        color_continuous_scale="RdBu",
        zmin=-1,
        zmax=1
    )
    fig.update_layout(height=700, width=900)
    fig
    return corr_df, available_cols


@app.cell
def _(corr_df, mo, pd):
    # Show correlations with target
    if "hit_30d" in corr_df.columns:
        target_corr = corr_df["hit_30d"].drop("hit_30d").sort_values(key=abs, ascending=False)
        target_corr_df = pd.DataFrame({
            "feature": target_corr.index,
            "correlation_with_hit_30d": target_corr.values.round(3)
        })

        mo.md("### Correlations with Target (hit_30d)")
    return target_corr_df,


@app.cell
def _(target_corr_df, mo):
    if 'target_corr_df' in dir():
        mo.ui.table(target_corr_df)
    return
```

**Step 2: Verify correlation matrix displays**

```bash
cd notebooks && marimo run 03_feature_analysis.py
```

Expected: Heatmap correlation matrix and table of correlations with target.

**Step 3: Commit**

```bash
git add notebooks/03_feature_analysis.py
git commit -m "feat(e7): add correlation matrix and target correlations"
```

---

## Task 13: Feature Analysis - Feature vs Outcome

**Files:**
- Modify: `notebooks/03_feature_analysis.py`

**Step 1: Add feature vs outcome analysis**

Add these cells to `notebooks/03_feature_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Feature vs Outcome")
    return


@app.cell
def _(mo):
    mo.md("Do features separate hits from misses?")
    return


@app.cell
def _(features_df, px):
    # Box plots for key features by hit/miss
    if "hit_30d" in features_df.columns and "channel_accuracy_30d" in features_df.columns:
        df = features_df[features_df["hit_30d"].notna()].copy()
        df["outcome"] = df["hit_30d"].map({0: "Miss", 1: "Hit"})

        fig = px.box(
            df[df["channel_accuracy_30d"].notna()],
            x="outcome",
            y="channel_accuracy_30d",
            title="Channel Accuracy (30d) by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
        fig
    return


@app.cell
def _(features_df, px):
    if "hit_30d" in features_df.columns and "mention_confidence" in features_df.columns:
        df = features_df[features_df["hit_30d"].notna()].copy()
        df["outcome"] = df["hit_30d"].map({0: "Miss", 1: "Hit"})

        fig = px.box(
            df[df["mention_confidence"].notna()],
            x="outcome",
            y="mention_confidence",
            title="Mention Confidence by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
        fig
    return


@app.cell
def _(features_df, px):
    if "hit_30d" in features_df.columns and "channel_ticker_hit_rate_30d" in features_df.columns:
        df = features_df[features_df["hit_30d"].notna()].copy()
        df["outcome"] = df["hit_30d"].map({0: "Miss", 1: "Hit"})

        fig = px.box(
            df[df["channel_ticker_hit_rate_30d"].notna()],
            x="outcome",
            y="channel_ticker_hit_rate_30d",
            title="Channel-Ticker Hit Rate (30d) by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
        fig
    return
```

**Step 2: Verify box plots display**

```bash
cd notebooks && marimo run 03_feature_analysis.py
```

Expected: Box plots comparing feature distributions for hits vs misses.

**Step 3: Commit**

```bash
git add notebooks/03_feature_analysis.py
git commit -m "feat(e7): add feature vs outcome box plots"
```

---

## Task 14: Feature Analysis - Cold Start & Temporal

**Files:**
- Modify: `notebooks/03_feature_analysis.py`

**Step 1: Add cold start and temporal analysis**

Add these cells to `notebooks/03_feature_analysis.py`:

```python
@app.cell
def _(mo):
    mo.md("## Cold-Start Analysis")
    return


@app.cell
def _(features_df, mo):
    if "channel_is_new" in features_df.columns and "hit_30d" in features_df.columns:
        cold_start = features_df.groupby("channel_is_new").agg({
            "hit_30d": ["count", "sum", "mean"]
        }).reset_index()
        cold_start.columns = ["is_new", "predictions", "hits", "hit_rate"]
        cold_start["is_new"] = cold_start["is_new"].map({0: "Established", 1: "New Channel"})
        cold_start["hit_rate"] = (cold_start["hit_rate"] * 100).round(1)

        mo.md(f"""
### Channel Cold-Start

| Type | Predictions | Hits | Hit Rate |
|------|-------------|------|----------|
| {cold_start.iloc[0]['is_new']} | {cold_start.iloc[0]['predictions']:,.0f} | {cold_start.iloc[0]['hits']:,.0f} | {cold_start.iloc[0]['hit_rate']}% |
| {cold_start.iloc[1]['is_new'] if len(cold_start) > 1 else 'N/A'} | {cold_start.iloc[1]['predictions']:,.0f if len(cold_start) > 1 else 'N/A'} | {cold_start.iloc[1]['hits']:,.0f if len(cold_start) > 1 else 'N/A'} | {cold_start.iloc[1]['hit_rate'] if len(cold_start) > 1 else 'N/A'}% |
""")
    return


@app.cell
def _(features_df, px):
    if "channel_sample_size" in features_df.columns:
        fig = px.histogram(
            features_df[features_df["channel_sample_size"].notna()],
            x="channel_sample_size",
            nbins=30,
            title="Distribution: channel_sample_size"
        )
        fig
    return


@app.cell
def _(mo):
    mo.md("## Temporal Patterns")
    return


@app.cell
def _(features_df, px):
    if "day_of_week" in features_df.columns and "hit_30d" in features_df.columns:
        dow_stats = features_df.groupby("day_of_week").agg({
            "hit_30d": ["count", "mean"]
        }).reset_index()
        dow_stats.columns = ["day_of_week", "predictions", "hit_rate"]
        dow_stats["hit_rate"] = (dow_stats["hit_rate"] * 100).round(1)
        dow_stats["day_name"] = dow_stats["day_of_week"].map({
            0: "Mon", 1: "Tue", 2: "Wed", 3: "Thu", 4: "Fri", 5: "Sat", 6: "Sun"
        })

        fig = px.bar(
            dow_stats,
            x="day_name",
            y="hit_rate",
            title="Hit Rate by Day of Week",
            labels={"day_name": "Day", "hit_rate": "Hit Rate (%)"},
            text="hit_rate"
        )
        fig.add_hline(y=50, line_dash="dash", line_color="gray")
        fig
    return
```

**Step 2: Verify cold start and temporal patterns display**

```bash
cd notebooks && marimo run 03_feature_analysis.py
```

Expected: Cold-start comparison table, sample size histogram, and day-of-week bar chart.

**Step 3: Commit**

```bash
git add notebooks/03_feature_analysis.py
git commit -m "feat(e7): add cold-start and temporal pattern analysis"
```

---

## Task 15: Signal Validation Notebook - Baseline Rates

**Files:**
- Create: `notebooks/04_signal_validation.py`

**Step 1: Create notebook with baseline hit rates**

Create `notebooks/04_signal_validation.py`:

```python
import marimo

__generated_with = "0.9.0"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    import pandas as pd
    import numpy as np
    import plotly.express as px
    import plotly.graph_objects as go
    from utils import query_df
    return mo, pd, np, px, go, query_df


@app.cell
def _(mo):
    mo.md("# Signal Validation")
    return


@app.cell
def _(mo):
    mo.md("## Baseline Hit Rates")
    return


@app.cell
def _(query_df, mo):
    # Hit rates by window
    baseline_rates = query_df("""
        SELECT
            window_days,
            COUNT(*) as predictions,
            SUM(hit) as hits,
            ROUND(SUM(hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes
        WHERE status = 'validated'
        GROUP BY window_days
        ORDER BY window_days
    """)

    mo.md(f"""
### Overall Hit Rates by Window

| Window | Predictions | Hits | Hit Rate | Avg Excess |
|--------|-------------|------|----------|------------|
{''.join([f"| {r['window_days']}d | {r['predictions']:,} | {r['hits']:,} | {r['hit_rate']}% | {r['avg_excess_pct']}% |" + chr(10) for _, r in baseline_rates.iterrows()])}
""")
    return baseline_rates,


@app.cell
def _(query_df, mo):
    # By sentiment
    sentiment_rates = query_df("""
        SELECT
            m.sentiment,
            o.window_days,
            COUNT(*) as predictions,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.status = 'validated'
        GROUP BY m.sentiment, o.window_days
        ORDER BY m.sentiment, o.window_days
    """)

    mo.md("### Hit Rates by Sentiment")
    return sentiment_rates,


@app.cell
def _(sentiment_rates, mo):
    mo.ui.table(sentiment_rates)
    return


if __name__ == "__main__":
    app.run()
```

**Step 2: Verify baseline rates display**

```bash
cd notebooks && marimo run 04_signal_validation.py
```

Expected: Tables showing hit rates by window and by sentiment.

**Step 3: Commit**

```bash
git add notebooks/04_signal_validation.py
git commit -m "feat(e7): add signal validation notebook with baseline rates"
```

---

## Task 16: Signal Validation - Confidence Calibration

**Files:**
- Modify: `notebooks/04_signal_validation.py`

**Step 1: Add confidence calibration section**

Add these cells to `notebooks/04_signal_validation.py`:

```python
@app.cell
def _(mo):
    mo.md("## Confidence Calibration")
    return


@app.cell
def _(mo):
    mo.md("Does higher confidence → higher hit rate?")
    return


@app.cell
def _(query_df, px):
    calibration = query_df("""
        SELECT
            CASE
                WHEN m.confidence < 0.5 THEN '0.0-0.5'
                WHEN m.confidence < 0.7 THEN '0.5-0.7'
                WHEN m.confidence < 0.85 THEN '0.7-0.85'
                ELSE '0.85-1.0'
            END as confidence_bucket,
            COUNT(*) as predictions,
            SUM(o.hit) as hits,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY confidence_bucket
        ORDER BY confidence_bucket
    """)

    fig = px.bar(
        calibration,
        x="confidence_bucket",
        y="hit_rate",
        title="Hit Rate by Confidence Bucket (30d window)",
        labels={"confidence_bucket": "Confidence", "hit_rate": "Hit Rate (%)"},
        text="hit_rate"
    )
    fig.add_hline(y=50, line_dash="dash", line_color="gray", annotation_text="Random")
    fig
    return calibration,


@app.cell
def _(calibration, mo):
    mo.ui.table(calibration)
    return


@app.cell
def _(query_df, px):
    # Calibration curve (finer buckets)
    fine_calibration = query_df("""
        SELECT
            ROUND(m.confidence, 1) as confidence_bucket,
            COUNT(*) as predictions,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 30 AND o.status = 'validated'
        GROUP BY confidence_bucket
        HAVING COUNT(*) >= 10
        ORDER BY confidence_bucket
    """)

    fig = px.line(
        fine_calibration,
        x="confidence_bucket",
        y="hit_rate",
        markers=True,
        title="Calibration Curve: Confidence vs Hit Rate",
        labels={"confidence_bucket": "Confidence", "hit_rate": "Hit Rate (%)"}
    )
    # Perfect calibration line would be y = x * 100
    fig.add_trace(go.Scatter(
        x=[0, 1],
        y=[0, 100],
        mode="lines",
        line=dict(dash="dash", color="gray"),
        name="Perfect calibration"
    ))
    fig
    return fine_calibration,
```

**Step 2: Verify calibration charts display**

```bash
cd notebooks && marimo run 04_signal_validation.py
```

Expected: Bar chart and line chart showing confidence calibration.

**Step 3: Commit**

```bash
git add notebooks/04_signal_validation.py
git commit -m "feat(e7): add confidence calibration analysis"
```

---

## Task 17: Signal Validation - Accuracy Persistence

**Files:**
- Modify: `notebooks/04_signal_validation.py`

**Step 1: Add accuracy persistence analysis**

Add these cells to `notebooks/04_signal_validation.py`:

```python
@app.cell
def _(mo):
    mo.md("## Channel Accuracy Persistence")
    return


@app.cell
def _(mo):
    mo.md("Does past accuracy predict future accuracy?")
    return


@app.cell
def _(query_df, px, np):
    # Compare first half vs second half performance
    persistence = query_df("""
        WITH ranked AS (
            SELECT
                c.id as channel_id,
                c.name as channel,
                o.hit,
                o.mention_date,
                ROW_NUMBER() OVER (PARTITION BY c.id ORDER BY o.mention_date) as rn,
                COUNT(*) OVER (PARTITION BY c.id) as total
            FROM outcomes o
            JOIN mentions m ON o.mention_id = m.id
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE o.window_days = 30 AND o.status = 'validated'
        ),
        halves AS (
            SELECT
                channel_id,
                channel,
                CASE WHEN rn <= total / 2 THEN 'first_half' ELSE 'second_half' END as period,
                hit
            FROM ranked
            WHERE total >= 20
        )
        SELECT
            channel,
            MAX(CASE WHEN period = 'first_half' THEN ROUND(AVG(hit) * 100, 1) END) as first_half_hit_rate,
            MAX(CASE WHEN period = 'second_half' THEN ROUND(AVG(hit) * 100, 1) END) as second_half_hit_rate
        FROM halves
        GROUP BY channel_id, channel
    """)

    if len(persistence) > 0:
        fig = px.scatter(
            persistence,
            x="first_half_hit_rate",
            y="second_half_hit_rate",
            text="channel",
            title="Accuracy Persistence: First Half vs Second Half",
            labels={
                "first_half_hit_rate": "First Half Hit Rate (%)",
                "second_half_hit_rate": "Second Half Hit Rate (%)"
            }
        )

        # Add diagonal (perfect persistence)
        fig.add_trace(go.Scatter(
            x=[0, 100],
            y=[0, 100],
            mode="lines",
            line=dict(dash="dash", color="gray"),
            name="Perfect persistence"
        ))
        fig.update_traces(textposition="top center", selector=dict(mode="markers+text"))

        # Calculate correlation
        corr = persistence["first_half_hit_rate"].corr(persistence["second_half_hit_rate"])
        fig.add_annotation(
            x=80, y=20,
            text=f"Correlation: {corr:.2f}",
            showarrow=False,
            font=dict(size=14)
        )
        fig
    return persistence,


@app.cell
def _(persistence, mo):
    if len(persistence) > 0:
        corr = persistence["first_half_hit_rate"].corr(persistence["second_half_hit_rate"])
        mo.md(f"""
**Interpretation:**
- Correlation = {corr:.2f}
- {'Strong persistence: past accuracy predicts future' if corr > 0.5 else 'Weak persistence: past accuracy may not predict future' if corr > 0.2 else 'No persistence: past accuracy does not predict future'}
""")
    return
```

**Step 2: Verify persistence analysis displays**

```bash
cd notebooks && marimo run 04_signal_validation.py
```

Expected: Scatter plot with correlation coefficient.

**Step 3: Commit**

```bash
git add notebooks/04_signal_validation.py
git commit -m "feat(e7): add channel accuracy persistence analysis"
```

---

## Task 18: Signal Validation - Decision Rules & Returns

**Files:**
- Modify: `notebooks/04_signal_validation.py`

**Step 1: Add simple decision rules and excess return distribution**

Add these cells to `notebooks/04_signal_validation.py`:

```python
@app.cell
def _(mo):
    mo.md("## Simple Decision Rules")
    return


@app.cell
def _(query_df, mo):
    # Test naive strategies
    strategies = []

    # Strategy 1: High channel accuracy
    s1 = query_df("""
        SELECT
            COUNT(*) as predictions,
            SUM(o.hit) as hits,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN prediction_features pf ON o.mention_id = pf.mention_id
        WHERE o.window_days = 30
          AND o.status = 'validated'
          AND pf.channel_accuracy_30d >= 0.6
    """).iloc[0]
    strategies.append({"strategy": "Channel accuracy >= 60%", **s1.to_dict()})

    # Strategy 2: High confidence
    s2 = query_df("""
        SELECT
            COUNT(*) as predictions,
            SUM(o.hit) as hits,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 30
          AND o.status = 'validated'
          AND m.confidence >= 0.8
    """).iloc[0]
    strategies.append({"strategy": "Confidence >= 80%", **s2.to_dict()})

    # Strategy 3: High channel-ticker accuracy
    s3 = query_df("""
        SELECT
            COUNT(*) as predictions,
            SUM(o.hit) as hits,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(o.excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes o
        JOIN prediction_features pf ON o.mention_id = pf.mention_id
        WHERE o.window_days = 30
          AND o.status = 'validated'
          AND pf.channel_ticker_hit_rate_30d >= 0.5
    """).iloc[0]
    strategies.append({"strategy": "Channel-ticker hit rate >= 50%", **s3.to_dict()})

    # Baseline
    baseline = query_df("""
        SELECT
            COUNT(*) as predictions,
            SUM(hit) as hits,
            ROUND(SUM(hit) * 100.0 / COUNT(*), 1) as hit_rate,
            ROUND(AVG(excess_return) * 100, 2) as avg_excess_pct
        FROM outcomes
        WHERE window_days = 30 AND status = 'validated'
    """).iloc[0]
    strategies.append({"strategy": "Baseline (all predictions)", **baseline.to_dict()})

    import pandas as pd
    strategies_df = pd.DataFrame(strategies)
    mo.ui.table(strategies_df)
    return strategies_df,


@app.cell
def _(mo):
    mo.md("## Excess Return Distribution")
    return


@app.cell
def _(query_df, px):
    returns = query_df("""
        SELECT
            o.excess_return,
            m.sentiment
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 30 AND o.status = 'validated'
    """)

    fig = px.histogram(
        returns,
        x="excess_return",
        nbins=50,
        title="Distribution of Excess Returns (30d)",
        labels={"excess_return": "Excess Return"}
    )
    fig.add_vline(x=0, line_dash="dash", line_color="red")
    fig
    return returns,


@app.cell
def _(returns, px):
    # By sentiment
    fig = px.histogram(
        returns,
        x="excess_return",
        color="sentiment",
        nbins=50,
        title="Excess Returns by Sentiment",
        labels={"excess_return": "Excess Return"},
        barmode="overlay",
        opacity=0.7
    )
    fig.add_vline(x=0, line_dash="dash", line_color="gray")
    fig
    return


@app.cell
def _(mo):
    mo.md("## Signal Strength Heatmap")
    return


@app.cell
def _(query_df, px):
    # Hit rate by confidence x channel accuracy bucket
    heatmap_data = query_df("""
        SELECT
            CASE
                WHEN m.confidence < 0.6 THEN 'Low (<0.6)'
                WHEN m.confidence < 0.8 THEN 'Med (0.6-0.8)'
                ELSE 'High (>=0.8)'
            END as confidence_bucket,
            CASE
                WHEN pf.channel_accuracy_30d < 0.4 THEN 'Low (<40%)'
                WHEN pf.channel_accuracy_30d < 0.6 THEN 'Med (40-60%)'
                ELSE 'High (>=60%)'
            END as accuracy_bucket,
            COUNT(*) as predictions,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN prediction_features pf ON o.mention_id = pf.mention_id
        WHERE o.window_days = 30
          AND o.status = 'validated'
          AND pf.channel_accuracy_30d IS NOT NULL
        GROUP BY confidence_bucket, accuracy_bucket
        HAVING COUNT(*) >= 5
    """)

    if len(heatmap_data) > 0:
        # Pivot for heatmap
        pivot = heatmap_data.pivot(
            index="accuracy_bucket",
            columns="confidence_bucket",
            values="hit_rate"
        )

        fig = px.imshow(
            pivot,
            text_auto=True,
            title="Hit Rate by Confidence × Channel Accuracy",
            labels={"x": "Confidence", "y": "Channel Accuracy", "color": "Hit Rate (%)"},
            color_continuous_scale=["red", "yellow", "green"]
        )
        fig
    return heatmap_data,
```

**Step 2: Verify decision rules and heatmap display**

```bash
cd notebooks && marimo run 04_signal_validation.py
```

Expected: Strategy comparison table, excess return histograms, and heatmap.

**Step 3: Commit**

```bash
git add notebooks/04_signal_validation.py
git commit -m "feat(e7): add decision rules and signal strength heatmap"
```

---

## Task 19: Final Verification & Documentation

**Files:**
- Update: `notebooks/README.md` (create)

**Step 1: Create README**

Create `notebooks/README.md`:

```markdown
# Alpha Notebooks

Marimo notebooks for exploring the Alpha trading signals pipeline.

## Setup

```bash
cd notebooks
python -m venv .venv
source .venv/bin/activate  # or .venv\Scripts\activate on Windows
pip install -e .
```

## Running Notebooks

```bash
# Run individual notebook
marimo run 01_data_overview.py

# Edit notebook (opens in browser)
marimo edit 01_data_overview.py
```

## Notebooks

### Phase 1: Exploratory (Pre-ML)

| Notebook | Purpose |
|----------|---------|
| `01_data_overview.py` | Volume, coverage, gaps, data quality |
| `02_channel_analysis.py` | Channel leaderboard, accuracy trends, rankings |
| `03_feature_analysis.py` | Feature distributions, correlations, cold-start |
| `04_signal_validation.py` | Baseline rates, calibration, decision rules |

### Phase 2: ML-Dependent (After E6)

Coming soon:
- `05_ticker_analysis.py`
- `06_time_series.py`
- `07_backtest.py`
- `08_signal_exploration.py`

## Database

Notebooks read from `data/alpha.db` by default. Override with:

```bash
export ALPHA_DB_PATH=/path/to/other.db
```
```

**Step 2: Run all notebooks to verify**

```bash
cd notebooks
marimo run 01_data_overview.py &
marimo run 02_channel_analysis.py &
marimo run 03_feature_analysis.py &
marimo run 04_signal_validation.py &
```

Verify each opens and displays data correctly.

**Step 3: Final commit**

```bash
git add notebooks/
git commit -m "feat(e7): complete Phase 1 notebooks with README"
```

---

## Summary

This plan creates 4 Marimo notebooks:

1. **Data Overview** - Summary stats, volume over time, coverage, quality checks
2. **Channel Analysis** - Leaderboard, hit rate comparison, trends, characteristics
3. **Feature Analysis** - Completeness, distributions, correlations, cold-start
4. **Signal Validation** - Baseline rates, calibration, persistence, decision rules

Total: 19 tasks, ~40 commits
