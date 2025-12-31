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


@app.cell
def _(mo):
    mo.md("## Confidence Calibration")
    return


@app.cell
def _(mo):
    mo.md("Does higher confidence -> higher hit rate?")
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
        WHERE o.window_days = 14 AND o.status = 'validated'
        GROUP BY confidence_bucket
        ORDER BY confidence_bucket
    """)

    calibration_fig = px.bar(
        calibration,
        x="confidence_bucket",
        y="hit_rate",
        title="Hit Rate by Confidence Bucket (14d window)",
        labels={"confidence_bucket": "Confidence", "hit_rate": "Hit Rate (%)"},
        text="hit_rate"
    )
    calibration_fig.add_hline(y=50, line_dash="dash", line_color="gray", annotation_text="Random")
    calibration_fig
    return calibration,


@app.cell
def _(calibration, mo):
    mo.ui.table(calibration)
    return


@app.cell
def _(query_df, px, go):
    # Calibration curve (finer buckets)
    fine_calibration = query_df("""
        SELECT
            ROUND(m.confidence, 1) as confidence_bucket,
            COUNT(*) as predictions,
            ROUND(SUM(o.hit) * 100.0 / COUNT(*), 1) as hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 14 AND o.status = 'validated'
        GROUP BY confidence_bucket
        HAVING COUNT(*) >= 10
        ORDER BY confidence_bucket
    """)

    calibration_curve_fig = px.line(
        fine_calibration,
        x="confidence_bucket",
        y="hit_rate",
        markers=True,
        title="Calibration Curve: Confidence vs Hit Rate",
        labels={"confidence_bucket": "Confidence", "hit_rate": "Hit Rate (%)"}
    )
    # Perfect calibration line would be y = x * 100
    calibration_curve_fig.add_trace(go.Scatter(
        x=[0, 1],
        y=[0, 100],
        mode="lines",
        line=dict(dash="dash", color="gray"),
        name="Perfect calibration"
    ))
    calibration_curve_fig
    return fine_calibration,


@app.cell
def _(mo):
    mo.md("## Channel Accuracy Persistence")
    return


@app.cell
def _(mo):
    mo.md("Does past accuracy predict future accuracy?")
    return


@app.cell
def _(query_df, px, go):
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
            WHERE o.window_days = 14 AND o.status = 'validated'
        ),
        halves AS (
            SELECT
                channel_id,
                channel,
                CASE WHEN rn <= total / 2 THEN 'first_half' ELSE 'second_half' END as period,
                hit
            FROM ranked
            WHERE total >= 10
        ),
        half_stats AS (
            SELECT
                channel_id,
                channel,
                period,
                ROUND(AVG(hit) * 100, 1) as hit_rate
            FROM halves
            GROUP BY channel_id, channel, period
        )
        SELECT
            channel,
            MAX(CASE WHEN period = 'first_half' THEN hit_rate END) as first_half_hit_rate,
            MAX(CASE WHEN period = 'second_half' THEN hit_rate END) as second_half_hit_rate
        FROM half_stats
        GROUP BY channel_id, channel
        HAVING first_half_hit_rate IS NOT NULL AND second_half_hit_rate IS NOT NULL
    """)

    if len(persistence) > 0:
        persistence_fig = px.scatter(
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
        persistence_fig.add_trace(go.Scatter(
            x=[0, 100],
            y=[0, 100],
            mode="lines",
            line=dict(dash="dash", color="gray"),
            name="Perfect persistence"
        ))
        persistence_fig.update_traces(textposition="top center", selector=dict(mode="markers+text"))

        # Calculate correlation
        persistence_corr = persistence["first_half_hit_rate"].corr(persistence["second_half_hit_rate"])
        persistence_fig.add_annotation(
            x=80, y=20,
            text=f"Correlation: {persistence_corr:.2f}",
            showarrow=False,
            font=dict(size=14)
        )
        persistence_fig
    return persistence,


@app.cell
def _(persistence, mo):
    if len(persistence) > 0:
        interp_corr = persistence["first_half_hit_rate"].corr(persistence["second_half_hit_rate"])
        mo.md(f"""
**Interpretation:**
- Correlation = {interp_corr:.2f}
- {'Strong persistence: past accuracy predicts future' if interp_corr > 0.5 else 'Weak persistence: past accuracy may not predict future' if interp_corr > 0.2 else 'No persistence: past accuracy does not predict future'}
""")
    return


@app.cell
def _(mo):
    mo.md("## Simple Decision Rules")
    return


@app.cell
def _(query_df, mo, pd):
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
        WHERE o.window_days = 14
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
        WHERE o.window_days = 14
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
        WHERE o.window_days = 14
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
        WHERE window_days = 14 AND status = 'validated'
    """).iloc[0]
    strategies.append({"strategy": "Baseline (all predictions)", **baseline.to_dict()})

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
        WHERE o.window_days = 14 AND o.status = 'validated'
    """)

    returns_hist_fig = px.histogram(
        returns,
        x="excess_return",
        nbins=50,
        title="Distribution of Excess Returns (14d)",
        labels={"excess_return": "Excess Return"}
    )
    returns_hist_fig.add_vline(x=0, line_dash="dash", line_color="red")
    returns_hist_fig
    return returns,


@app.cell
def _(returns, px):
    # By sentiment
    sentiment_returns_fig = px.histogram(
        returns,
        x="excess_return",
        color="sentiment",
        nbins=50,
        title="Excess Returns by Sentiment",
        labels={"excess_return": "Excess Return"},
        barmode="overlay",
        opacity=0.7
    )
    sentiment_returns_fig.add_vline(x=0, line_dash="dash", line_color="gray")
    sentiment_returns_fig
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
        WHERE o.window_days = 14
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

        heatmap_fig = px.imshow(
            pivot,
            text_auto=True,
            title="Hit Rate by Confidence x Channel Accuracy",
            labels={"x": "Confidence", "y": "Channel Accuracy", "color": "Hit Rate (%)"},
            color_continuous_scale=["red", "yellow", "green"]
        )
        heatmap_fig
    return heatmap_data,


if __name__ == "__main__":
    app.run()
