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
    completeness_fig = px.bar(
        stats_df[stats_df["pct_complete"] < 100],
        y="feature",
        x="pct_complete",
        orientation="h",
        title="Feature Completeness (showing < 100%)",
        labels={"feature": "Feature", "pct_complete": "% Complete"},
        color="pct_complete",
        color_continuous_scale=["red", "yellow", "green"]
    )
    completeness_fig.update_layout(height=max(400, len(stats_df) * 20))
    completeness_fig
    return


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
    accuracy_30d_fig = None
    if "channel_accuracy_30d" in features_df.columns:
        accuracy_30d_fig = px.histogram(
            features_df[features_df["channel_accuracy_30d"].notna()],
            x="channel_accuracy_30d",
            nbins=30,
            title="Distribution: channel_accuracy_30d"
        )
    return accuracy_30d_fig,


@app.cell
def _(mo):
    mo.md("### Channel Accuracy Trend")
    return


@app.cell
def _(features_df, px):
    accuracy_trend_fig = None
    if "channel_accuracy_trend" in features_df.columns:
        accuracy_trend_fig = px.histogram(
            features_df[features_df["channel_accuracy_trend"].notna()],
            x="channel_accuracy_trend",
            nbins=30,
            title="Distribution: channel_accuracy_trend"
        )
    return accuracy_trend_fig,


@app.cell
def _(mo):
    mo.md("### Mention Confidence")
    return


@app.cell
def _(features_df, px):
    confidence_fig = None
    if "mention_confidence" in features_df.columns:
        confidence_fig = px.histogram(
            features_df[features_df["mention_confidence"].notna()],
            x="mention_confidence",
            nbins=30,
            title="Distribution: mention_confidence"
        )
    return confidence_fig,


@app.cell
def _(mo):
    mo.md("### Ticker Bullish Ratio (30d)")
    return


@app.cell
def _(features_df, px):
    bullish_ratio_fig = None
    if "ticker_bullish_ratio_30d" in features_df.columns:
        bullish_ratio_fig = px.histogram(
            features_df[features_df["ticker_bullish_ratio_30d"].notna()],
            x="ticker_bullish_ratio_30d",
            nbins=30,
            title="Distribution: ticker_bullish_ratio_30d"
        )
    return bullish_ratio_fig,


@app.cell
def _(mo):
    mo.md("### SPY Return (7d)")
    return


@app.cell
def _(features_df, px):
    spy_return_fig = None
    if "spy_return_7d" in features_df.columns:
        spy_return_fig = px.histogram(
            features_df[features_df["spy_return_7d"].notna()],
            x="spy_return_7d",
            nbins=30,
            title="Distribution: spy_return_7d"
        )
    return spy_return_fig,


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
        "hit_14d"  # Target
    ]

    # Filter to columns that exist
    available_cols = [c for c in numeric_cols if c in features_df.columns]

    # Calculate correlation matrix
    corr_df = features_df[available_cols].corr()

    corr_matrix_fig = px.imshow(
        corr_df,
        text_auto=".2f",
        title="Feature Correlation Matrix",
        color_continuous_scale="RdBu",
        zmin=-1,
        zmax=1
    )
    corr_matrix_fig.update_layout(height=700, width=900)
    return corr_df, available_cols, corr_matrix_fig


@app.cell
def _(corr_df, mo, pd):
    # Show correlations with target
    if "hit_14d" in corr_df.columns:
        target_corr = corr_df["hit_14d"].drop("hit_14d").sort_values(key=abs, ascending=False)
        target_corr_df = pd.DataFrame({
            "feature": target_corr.index,
            "correlation_with_hit_14d": target_corr.values.round(3)
        })

        mo.md("### Correlations with Target (hit_14d)")
    return target_corr_df,


@app.cell
def _(target_corr_df, mo):
    if 'target_corr_df' in dir():
        mo.ui.table(target_corr_df)
    return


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
    accuracy_box_fig = None
    if "hit_14d" in features_df.columns and "channel_accuracy_30d" in features_df.columns:
        accuracy_df = features_df[features_df["hit_14d"].notna()].copy()
        accuracy_df["outcome"] = accuracy_df["hit_14d"].map({0: "Miss", 1: "Hit"})

        accuracy_box_fig = px.box(
            accuracy_df[accuracy_df["channel_accuracy_30d"].notna()],
            x="outcome",
            y="channel_accuracy_30d",
            title="Channel Accuracy (30d) by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
    return accuracy_box_fig,


@app.cell
def _(features_df, px):
    conf_box_fig = None
    if "hit_14d" in features_df.columns and "mention_confidence" in features_df.columns:
        conf_df = features_df[features_df["hit_14d"].notna()].copy()
        conf_df["outcome"] = conf_df["hit_14d"].map({0: "Miss", 1: "Hit"})

        conf_box_fig = px.box(
            conf_df[conf_df["mention_confidence"].notna()],
            x="outcome",
            y="mention_confidence",
            title="Mention Confidence by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
    return conf_box_fig,


@app.cell
def _(features_df, px):
    ticker_hr_box_fig = None
    if "hit_14d" in features_df.columns and "channel_ticker_hit_rate_30d" in features_df.columns:
        ticker_hr_df = features_df[features_df["hit_14d"].notna()].copy()
        ticker_hr_df["outcome"] = ticker_hr_df["hit_14d"].map({0: "Miss", 1: "Hit"})

        ticker_hr_box_fig = px.box(
            ticker_hr_df[ticker_hr_df["channel_ticker_hit_rate_30d"].notna()],
            x="outcome",
            y="channel_ticker_hit_rate_30d",
            title="Channel-Ticker Hit Rate (30d) by Outcome",
            color="outcome",
            color_discrete_map={"Hit": "green", "Miss": "red"}
        )
    return ticker_hr_box_fig,


@app.cell
def _(mo):
    mo.md("## Cold-Start Analysis")
    return


@app.cell
def _(features_df, mo, pd):
    if "channel_is_new" in features_df.columns and "hit_14d" in features_df.columns:
        cold_start_df = features_df[features_df["hit_14d"].notna()]
        if len(cold_start_df) > 0:
            cold_start = cold_start_df.groupby("channel_is_new").agg({
                "hit_14d": ["count", "sum", "mean"]
            }).reset_index()
            cold_start.columns = ["is_new", "predictions", "hits", "hit_rate"]
            cold_start["is_new"] = cold_start["is_new"].map({0: "Established", 1: "New Channel"})
            cold_start["hit_rate"] = pd.to_numeric(cold_start["hit_rate"], errors="coerce").fillna(0) * 100
            cold_start["hit_rate"] = cold_start["hit_rate"].round(1)

            # Build table rows safely
            row1 = f"| {cold_start.iloc[0]['is_new']} | {cold_start.iloc[0]['predictions']:,.0f} | {cold_start.iloc[0]['hits']:,.0f} | {cold_start.iloc[0]['hit_rate']}% |"
            if len(cold_start) > 1:
                row2 = f"| {cold_start.iloc[1]['is_new']} | {cold_start.iloc[1]['predictions']:,.0f} | {cold_start.iloc[1]['hits']:,.0f} | {cold_start.iloc[1]['hit_rate']}% |"
            else:
                row2 = "| N/A | N/A | N/A | N/A |"

            mo.md(f"""
### Channel Cold-Start

| Type | Predictions | Hits | Hit Rate |
|------|-------------|------|----------|
{row1}
{row2}
""")
        else:
            mo.md("### Channel Cold-Start\n\nNo validated outcomes yet.")
    return


@app.cell
def _(features_df, px):
    sample_size_fig = None
    if "channel_sample_size" in features_df.columns:
        sample_size_fig = px.histogram(
            features_df[features_df["channel_sample_size"].notna()],
            x="channel_sample_size",
            nbins=30,
            title="Distribution: channel_sample_size"
        )
    return sample_size_fig,


@app.cell
def _(mo):
    mo.md("## Temporal Patterns")
    return


@app.cell
def _(features_df, px, pd):
    dow_fig = None
    if "day_of_week" in features_df.columns and "hit_14d" in features_df.columns:
        dow_df = features_df[features_df["hit_14d"].notna()]
        if len(dow_df) > 0:
            dow_stats = dow_df.groupby("day_of_week").agg({
                "hit_14d": ["count", "mean"]
            }).reset_index()
            dow_stats.columns = ["day_of_week", "predictions", "hit_rate"]
            dow_stats["hit_rate"] = pd.to_numeric(dow_stats["hit_rate"], errors="coerce").fillna(0) * 100
            dow_stats["hit_rate"] = dow_stats["hit_rate"].round(1)
            dow_stats["day_name"] = dow_stats["day_of_week"].map({
                0: "Mon", 1: "Tue", 2: "Wed", 3: "Thu", 4: "Fri", 5: "Sat", 6: "Sun"
            })

            dow_fig = px.bar(
                dow_stats,
                x="day_name",
                y="hit_rate",
                title="Hit Rate by Day of Week",
                labels={"day_name": "Day", "hit_rate": "Hit Rate (%)"},
                text="hit_rate"
            )
            dow_fig.add_hline(y=50, line_dash="dash", line_color="gray")
    return dow_fig,


if __name__ == "__main__":
    app.run()
