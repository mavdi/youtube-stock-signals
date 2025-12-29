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


if __name__ == "__main__":
    app.run()
