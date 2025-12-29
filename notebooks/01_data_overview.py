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
    def safe_count(sql: str) -> int:
        """Safely run a count query, returning 0 if table doesn't exist."""
        try:
            return query_df(sql).iloc[0]["n"]
        except Exception:
            return 0

    # Get counts
    stats = {
        "Channels": safe_count("SELECT COUNT(*) as n FROM channels"),
        "Videos": safe_count("SELECT COUNT(*) as n FROM videos"),
        "Mentions": safe_count("SELECT COUNT(*) as n FROM mentions"),
        "Unique Tickers": safe_count("SELECT COUNT(DISTINCT ticker) as n FROM mentions"),
        "Outcomes": safe_count("SELECT COUNT(*) as n FROM outcomes"),
        "Prediction Features": safe_count("SELECT COUNT(*) as n FROM prediction_features"),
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


@app.cell
def _(mo):
    mo.md("## Data Quality Checks")
    return


@app.cell
def _(query_df, mo):
    def safe_count_quality(sql: str) -> int:
        """Safely run a count query, returning 0 if table doesn't exist."""
        try:
            return query_df(sql).iloc[0]["n"]
        except Exception:
            return 0

    # Mentions missing outcomes
    mentions_without_outcomes = query_df("""
        SELECT COUNT(*) as n
        FROM mentions m
        WHERE NOT EXISTS (
            SELECT 1 FROM outcomes o WHERE o.mention_id = m.id
        )
    """).iloc[0]["n"]

    total_mentions_quality = query_df("SELECT COUNT(*) as n FROM mentions").iloc[0]["n"]
    missing_pct = (mentions_without_outcomes / total_mentions_quality * 100) if total_mentions_quality > 0 else 0

    # Videos without transcripts
    videos_no_transcript = query_df("""
        SELECT COUNT(*) as n FROM videos WHERE transcript IS NULL OR transcript = ''
    """).iloc[0]["n"]
    total_videos_quality = query_df("SELECT COUNT(*) as n FROM videos").iloc[0]["n"]

    # Unknown tickers
    unknown_tickers = safe_count_quality("""
        SELECT COUNT(*) as n FROM unknown_tickers WHERE resolved = 0
    """)

    # Price data gaps
    tickers_missing_prices = safe_count_quality("""
        SELECT COUNT(DISTINCT m.ticker) as n
        FROM mentions m
        WHERE NOT EXISTS (
            SELECT 1 FROM prices p WHERE p.ticker = m.ticker
        )
    """)

    mo.md(f"""
| Check | Count | Percentage |
|-------|-------|------------|
| Mentions without outcomes | {mentions_without_outcomes:,} | {missing_pct:.1f}% |
| Videos without transcripts | {videos_no_transcript:,} | {(videos_no_transcript/total_videos_quality*100) if total_videos_quality > 0 else 0:.1f}% |
| Unresolved unknown tickers | {unknown_tickers:,} | - |
| Tickers missing price data | {tickers_missing_prices:,} | - |
""")
    return


@app.cell
def _(query_df, mo):
    def safe_query_unknown(sql: str):
        """Safely run a query, returning empty dataframe if table doesn't exist."""
        try:
            return query_df(sql)
        except Exception:
            import pandas as pd
            return pd.DataFrame()

    # Show unknown tickers if any
    unknown = safe_query_unknown("""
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


if __name__ == "__main__":
    app.run()
