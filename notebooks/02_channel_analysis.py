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

    _fig = px.bar(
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
    _fig.add_vline(x=50, line_dash="dash", line_color="gray", annotation_text="50%")
    _fig.update_layout(showlegend=False, height=max(400, len(hit_rates) * 30))
    _fig
    return hit_rates,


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

        _fig = px.line(
            accuracy_over_time,
            x="month",
            y="hit_rate",
            color="channel",
            title="30-Day Hit Rate Over Time",
            labels={"month": "Month", "hit_rate": "Hit Rate (%)", "channel": "Channel"}
        )
        _fig.add_hline(y=50, line_dash="dash", line_color="gray")
        _fig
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
        _fig = px.scatter(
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
        _fig.add_hline(y=0, line_dash="dash", line_color="gray")
        _fig.add_vline(x=50, line_dash="dash", line_color="gray")
        _fig.update_traces(textposition="top center")

        # Add quadrant labels
        _fig.add_annotation(x=75, y=10, text="Good & Improving", showarrow=False, font=dict(color="green"))
        _fig.add_annotation(x=75, y=-10, text="Good & Declining", showarrow=False, font=dict(color="orange"))
        _fig.add_annotation(x=25, y=10, text="Bad & Improving", showarrow=False, font=dict(color="blue"))
        _fig.add_annotation(x=25, y=-10, text="Bad & Declining", showarrow=False, font=dict(color="red"))
        _fig
    return trend_data,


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

    _fig = px.scatter(
        volume_vs_accuracy,
        x="predictions",
        y="hit_rate",
        text="channel",
        title="Prediction Volume vs Hit Rate",
        labels={"predictions": "Total Predictions", "hit_rate": "Hit Rate (%)"}
    )
    _fig.add_hline(y=50, line_dash="dash", line_color="gray")
    _fig.update_traces(textposition="top center")
    _fig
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

    _fig = px.scatter(
        confidence_vs_accuracy,
        x="avg_confidence",
        y="hit_rate",
        text="channel",
        title="Average Confidence vs Hit Rate",
        labels={"avg_confidence": "Avg Confidence", "hit_rate": "Hit Rate (%)"}
    )
    _fig.add_hline(y=50, line_dash="dash", line_color="gray")
    _fig.update_traces(textposition="top center")
    _fig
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

    _fig = px.bar(
        excess_returns,
        y="channel",
        x="avg_excess_pct",
        orientation="h",
        title="Average Excess Return by Channel (30d)",
        labels={"channel": "Channel", "avg_excess_pct": "Avg Excess Return (%)"},
        color="avg_excess_pct",
        color_continuous_scale=["red", "yellow", "green"]
    )
    _fig.add_vline(x=0, line_dash="dash", line_color="gray")
    _fig.update_layout(height=max(400, len(excess_returns) * 30))
    _fig
    return excess_returns,


if __name__ == "__main__":
    app.run()
