#!/usr/bin/env python3
"""Generate Feature Analysis report with saved figures."""

import sys
from pathlib import Path

# Add notebooks to path for utils
sys.path.insert(0, str(Path(__file__).parent.parent / "notebooks"))

import pandas as pd
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns
from datetime import datetime
from utils import get_prediction_features, query_df

# Output directory
REPORT_DIR = Path(__file__).parent.parent / "reports"
REPORT_DIR.mkdir(exist_ok=True)

def save_fig(name: str):
    """Save figure and close."""
    path = REPORT_DIR / f"{name}.png"
    plt.savefig(path, dpi=150, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"  Saved: {path}")
    return path


def generate_feature_completeness(df: pd.DataFrame, feature_cols: list):
    """Generate feature completeness chart."""
    print("\n[1/6] Feature Completeness...")

    stats = []
    for col in feature_cols:
        non_null = df[col].notna().sum()
        total = len(df)
        stats.append({
            "feature": col,
            "non_null": non_null,
            "pct_complete": round(non_null / total * 100, 1) if total > 0 else 0,
        })

    stats_df = pd.DataFrame(stats).sort_values("pct_complete", ascending=True)
    incomplete = stats_df[stats_df["pct_complete"] < 100]

    if len(incomplete) > 0:
        plt.figure(figsize=(10, max(6, len(incomplete) * 0.4)))
        colors = plt.cm.RdYlGn(incomplete["pct_complete"] / 100)
        plt.barh(incomplete["feature"], incomplete["pct_complete"], color=colors)
        plt.xlabel("% Complete")
        plt.title("Feature Completeness (showing < 100%)")
        plt.xlim(0, 100)
        for i, (_, row) in enumerate(incomplete.iterrows()):
            plt.text(row["pct_complete"] + 1, i, f"{row['pct_complete']}%", va='center')
        save_fig("01_feature_completeness")

    return stats_df


def generate_distributions(df: pd.DataFrame):
    """Generate distribution histograms for key features."""
    print("\n[2/6] Feature Distributions...")

    features = [
        ("channel_accuracy_30d", "Channel Accuracy (30d)"),
        ("channel_accuracy_trend", "Channel Accuracy Trend"),
        ("mention_confidence", "Mention Confidence"),
        ("ticker_bullish_ratio_30d", "Ticker Bullish Ratio (30d)"),
        ("spy_return_7d", "SPY Return (7d)"),
        ("spy_realized_vol_20d", "SPY Realized Volatility (20d)"),
    ]

    fig, axes = plt.subplots(2, 3, figsize=(15, 10))
    axes = axes.flatten()

    for i, (col, title) in enumerate(features):
        ax = axes[i]
        if col in df.columns:
            data = df[col].dropna()
            if len(data) > 0:
                ax.hist(data, bins=30, edgecolor='black', alpha=0.7)
                ax.axvline(data.mean(), color='red', linestyle='--', label=f'Mean: {data.mean():.3f}')
                ax.axvline(data.median(), color='blue', linestyle=':', label=f'Median: {data.median():.3f}')
                ax.legend(fontsize=8)
                ax.set_xlabel(col)
                ax.set_ylabel("Count")
            else:
                ax.text(0.5, 0.5, "No data", ha='center', va='center', transform=ax.transAxes)
        else:
            ax.text(0.5, 0.5, "Column missing", ha='center', va='center', transform=ax.transAxes)
        ax.set_title(title)

    plt.tight_layout()
    save_fig("02_feature_distributions")


def generate_correlation_matrix(df: pd.DataFrame):
    """Generate correlation matrix heatmap."""
    print("\n[3/6] Correlation Matrix...")

    numeric_cols = [
        "channel_accuracy_7d", "channel_accuracy_30d", "channel_accuracy_90d",
        "channel_accuracy_trend", "channel_velocity_trend",
        "channel_avg_confidence_30d", "channel_videos_30d",
        "ticker_bullish_ratio_30d", "ticker_mention_velocity_7d",
        "ticker_weighted_confidence_30d", "ticker_hit_rate_30d",
        "mention_confidence",
        "channel_ticker_hit_rate_30d",
        "spy_return_7d", "spy_realized_vol_20d",
        "hit_14d"
    ]

    available_cols = [c for c in numeric_cols if c in df.columns]
    corr_df = df[available_cols].corr()

    plt.figure(figsize=(14, 12))
    mask = np.triu(np.ones_like(corr_df, dtype=bool), k=1)
    sns.heatmap(corr_df, annot=True, fmt=".2f", cmap="RdBu_r", center=0,
                vmin=-1, vmax=1, square=True, linewidths=0.5)
    plt.title("Feature Correlation Matrix")
    plt.tight_layout()
    save_fig("03_correlation_matrix")

    # Also save correlations with target
    if "hit_14d" in corr_df.columns:
        target_corr = corr_df["hit_14d"].drop("hit_14d").sort_values(key=abs, ascending=False)
        print("\n  Correlations with hit_14d:")
        for feat, val in target_corr.items():
            print(f"    {feat}: {val:.3f}")

    return corr_df


def generate_feature_vs_outcome(df: pd.DataFrame):
    """Generate box plots showing feature distributions by outcome."""
    print("\n[4/6] Feature vs Outcome...")

    if "hit_14d" not in df.columns:
        print("  Skipped: hit_14d not in data")
        return

    outcome_df = df[df["hit_14d"].notna()].copy()
    outcome_df["outcome"] = outcome_df["hit_14d"].map({0: "Miss", 1: "Hit"})

    features = [
        ("channel_accuracy_30d", "Channel Accuracy (30d)"),
        ("mention_confidence", "Mention Confidence"),
        ("channel_ticker_hit_rate_30d", "Channel-Ticker Hit Rate (30d)"),
    ]

    fig, axes = plt.subplots(1, 3, figsize=(15, 5))

    for i, (col, title) in enumerate(features):
        ax = axes[i]
        if col in outcome_df.columns:
            data = outcome_df[outcome_df[col].notna()]
            if len(data) > 0:
                colors = {"Hit": "green", "Miss": "red"}
                for outcome in ["Miss", "Hit"]:
                    subset = data[data["outcome"] == outcome][col]
                    ax.boxplot([subset], positions=[0 if outcome == "Miss" else 1],
                               patch_artist=True,
                               boxprops=dict(facecolor=colors[outcome], alpha=0.7))
                ax.set_xticks([0, 1])
                ax.set_xticklabels(["Miss", "Hit"])
                ax.set_ylabel(col)
            else:
                ax.text(0.5, 0.5, "No data", ha='center', va='center', transform=ax.transAxes)
        else:
            ax.text(0.5, 0.5, "Column missing", ha='center', va='center', transform=ax.transAxes)
        ax.set_title(title)

    plt.suptitle("Feature Distributions by Outcome (14d)", fontsize=14)
    plt.tight_layout()
    save_fig("04_feature_vs_outcome")


def generate_cold_start_analysis(df: pd.DataFrame):
    """Generate cold-start analysis."""
    print("\n[5/6] Cold-Start Analysis...")

    if "channel_is_new" not in df.columns or "hit_14d" not in df.columns:
        print("  Skipped: required columns missing")
        return

    cold_df = df[df["hit_14d"].notna()]
    if len(cold_df) == 0:
        print("  Skipped: no validated outcomes")
        return

    cold_start = cold_df.groupby("channel_is_new").agg({
        "hit_14d": ["count", "sum", "mean"]
    }).reset_index()
    cold_start.columns = ["is_new", "predictions", "hits", "hit_rate"]
    cold_start["is_new"] = cold_start["is_new"].map({0: "Established", 1: "New Channel"})
    cold_start["hit_rate"] = cold_start["hit_rate"] * 100

    plt.figure(figsize=(8, 5))
    colors = ["steelblue", "orange"]
    bars = plt.bar(cold_start["is_new"], cold_start["hit_rate"], color=colors)
    plt.axhline(50, color='gray', linestyle='--', label='Random baseline')
    plt.ylabel("Hit Rate (%)")
    plt.title("Cold-Start Analysis: Hit Rate by Channel Type")
    plt.ylim(0, 100)

    for bar, (_, row) in zip(bars, cold_start.iterrows()):
        plt.text(bar.get_x() + bar.get_width()/2, bar.get_height() + 2,
                f"{row['hit_rate']:.1f}%\n(n={int(row['predictions'])})",
                ha='center', va='bottom')

    plt.legend()
    save_fig("05_cold_start_analysis")

    print("\n  Cold-Start Summary:")
    for _, row in cold_start.iterrows():
        print(f"    {row['is_new']}: {row['hit_rate']:.1f}% ({int(row['predictions'])} predictions)")


def generate_temporal_patterns(df: pd.DataFrame):
    """Generate day-of-week hit rate chart."""
    print("\n[6/6] Temporal Patterns...")

    if "day_of_week" not in df.columns or "hit_14d" not in df.columns:
        print("  Skipped: required columns missing")
        return

    dow_df = df[df["hit_14d"].notna()]
    if len(dow_df) == 0:
        print("  Skipped: no validated outcomes")
        return

    dow_stats = dow_df.groupby("day_of_week").agg({
        "hit_14d": ["count", "mean"]
    }).reset_index()
    dow_stats.columns = ["day_of_week", "predictions", "hit_rate"]
    dow_stats["hit_rate"] = dow_stats["hit_rate"] * 100
    dow_stats["day_name"] = dow_stats["day_of_week"].map({
        0: "Mon", 1: "Tue", 2: "Wed", 3: "Thu", 4: "Fri", 5: "Sat", 6: "Sun"
    })

    plt.figure(figsize=(10, 5))
    colors = plt.cm.Blues(np.linspace(0.4, 0.8, len(dow_stats)))
    bars = plt.bar(dow_stats["day_name"], dow_stats["hit_rate"], color=colors)
    plt.axhline(50, color='gray', linestyle='--', label='Random baseline')
    plt.ylabel("Hit Rate (%)")
    plt.xlabel("Day of Week")
    plt.title("Hit Rate by Day of Week (14d window)")
    plt.ylim(0, max(100, dow_stats["hit_rate"].max() + 10))

    for bar, (_, row) in zip(bars, dow_stats.iterrows()):
        plt.text(bar.get_x() + bar.get_width()/2, bar.get_height() + 1,
                f"{row['hit_rate']:.1f}%", ha='center', va='bottom', fontsize=9)

    plt.legend()
    save_fig("06_temporal_patterns")


def generate_summary_markdown(df: pd.DataFrame, stats_df: pd.DataFrame, corr_df: pd.DataFrame):
    """Generate markdown summary."""
    print("\n[Summary] Generating markdown report...")

    summary = f"""# Feature Analysis Report
Generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}

## Overview
- **Total prediction features:** {len(df):,}
- **Features analyzed:** {len(stats_df)}
- **Validated outcomes (14d):** {df['hit_14d'].notna().sum():,}

## Charts

### 1. Feature Completeness
![Feature Completeness](01_feature_completeness.png)

### 2. Feature Distributions
![Feature Distributions](02_feature_distributions.png)

### 3. Correlation Matrix
![Correlation Matrix](03_correlation_matrix.png)

### 4. Feature vs Outcome
![Feature vs Outcome](04_feature_vs_outcome.png)

### 5. Cold-Start Analysis
![Cold-Start Analysis](05_cold_start_analysis.png)

### 6. Temporal Patterns
![Temporal Patterns](06_temporal_patterns.png)

## Key Correlations with Target (hit_14d)
"""

    if "hit_14d" in corr_df.columns:
        target_corr = corr_df["hit_14d"].drop("hit_14d").sort_values(key=abs, ascending=False)
        for feat, val in target_corr.head(10).items():
            summary += f"- **{feat}:** {val:.3f}\n"

    report_path = REPORT_DIR / "feature_analysis_report.md"
    report_path.write_text(summary)
    print(f"  Saved: {report_path}")


def main():
    print("=" * 60)
    print("Feature Analysis Report Generator")
    print("=" * 60)

    print("\nLoading prediction features...")
    df = get_prediction_features()
    print(f"  Loaded {len(df):,} rows")

    # Identify feature columns
    exclude_cols = ['mention_id', 'ticker', 'channel_id', 'mention_date',
                    'channel_name', 'mention_sentiment', 'features_built_at']
    feature_cols = [c for c in df.columns if c not in exclude_cols]

    # Generate all charts
    stats_df = generate_feature_completeness(df, feature_cols)
    generate_distributions(df)
    corr_df = generate_correlation_matrix(df)
    generate_feature_vs_outcome(df)
    generate_cold_start_analysis(df)
    generate_temporal_patterns(df)
    generate_summary_markdown(df, stats_df, corr_df)

    print("\n" + "=" * 60)
    print("Report complete! Files saved to:", REPORT_DIR)
    print("=" * 60)


if __name__ == "__main__":
    main()
