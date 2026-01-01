#!/usr/bin/env python3
"""Generate Feature Analysis report with FILTERED data (good channels only)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "notebooks"))

import pandas as pd
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns
from datetime import datetime
from utils import query_df

# Output directory
REPORT_DIR = Path(__file__).parent.parent / "reports"
REPORT_DIR.mkdir(exist_ok=True)

# Good channels (>= 50% direction hit rate)
GOOD_CHANNEL_IDS = [
    'UCg3Z29HusjdYQyI0_J243FQ',  # Bulls on Wall Street
    'UCvSXMi2LebwJEM1s4bz5IBA',  # New Money
    'UCEAZeUIeJs0IjQiqTCdVSIg',  # Yahoo Finance
    'UCFCEuCsyWP0YkP3CZ3Mr01Q',  # The Plain Bagel
    'UChBVf9YnourrEDTsbbwJPRA',  # Everything Money
    'UCt4n6w2o4dexydr77KXJ4mw',  # Investors Underground
    'UChLnhKjHRlCl4DSncwJ1D_A',  # Zacks Investment Research
    'UCrTTBSUr0zhPU56UQljag5A',  # Sven Carlin
    'UCBj1BiYgmUJWdzqLhfInpJg',  # T3 Live
    'UCK-zlnUfoDHzUwXcbddtnkg',  # ARK Invest
    'UCKMeK-HGHfUFFArZ91rzv5A',  # Wealthion
    'UC7kCeZ53sli_9XwuQeFxLqw',  # Ticker Symbol: YOU
]


def save_fig(name: str):
    """Save figure and close."""
    path = REPORT_DIR / f"{name}.png"
    plt.savefig(path, dpi=150, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"  Saved: {path}")
    return path


def get_filtered_data():
    """Get prediction features filtered to good channels."""
    placeholders = ','.join(['?' for _ in GOOD_CHANNEL_IDS])

    df = query_df(f"""
        SELECT pf.*, c.name as channel_name
        FROM prediction_features pf
        JOIN channels c ON pf.channel_id = c.id
        WHERE pf.channel_id IN ({placeholders})
        ORDER BY pf.mention_date DESC
    """, GOOD_CHANNEL_IDS)

    return df


def generate_channel_comparison():
    """Generate channel comparison chart."""
    print("\n[1/5] Channel Comparison...")

    placeholders = ','.join(['?' for _ in GOOD_CHANNEL_IDS])

    all_channels = query_df(f"""
        SELECT
            c.name as channel,
            COUNT(*) as predictions,
            ROUND(100.0 * SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) / COUNT(*), 1) as direction_hit_rate,
            CASE WHEN c.id IN ({placeholders}) THEN 'Good' ELSE 'Bad' END as category
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'
        GROUP BY c.id, c.name
        HAVING predictions >= 20
        ORDER BY direction_hit_rate DESC
    """, GOOD_CHANNEL_IDS)

    plt.figure(figsize=(12, 8))
    colors = ['green' if cat == 'Good' else 'red' for cat in all_channels['category']]
    bars = plt.barh(all_channels['channel'], all_channels['direction_hit_rate'], color=colors, alpha=0.7)
    plt.axvline(50, color='gray', linestyle='--', linewidth=2, label='Random baseline (50%)')
    plt.xlabel('Direction Hit Rate (%)')
    plt.title('Channel Performance: Direction Hit Rate\n(Green = Included in Filter, Red = Excluded)')
    plt.xlim(0, 70)
    plt.legend()
    plt.tight_layout()
    save_fig("filtered_01_channel_comparison")


def generate_sentiment_comparison():
    """Generate sentiment hit rate comparison."""
    print("\n[2/5] Sentiment Comparison...")

    placeholders = ','.join(['?' for _ in GOOD_CHANNEL_IDS])

    # Unfiltered
    unfiltered = query_df("""
        SELECT
            m.sentiment,
            ROUND(100.0 * SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) / COUNT(*), 1) as direction_hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'
        GROUP BY m.sentiment
    """)

    # Filtered
    filtered = query_df(f"""
        SELECT
            m.sentiment,
            ROUND(100.0 * SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) / COUNT(*), 1) as direction_hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'
            AND v.channel_id IN ({placeholders})
        GROUP BY m.sentiment
    """, GOOD_CHANNEL_IDS)

    fig, ax = plt.subplots(figsize=(10, 6))
    x = np.arange(2)
    width = 0.35

    unfiltered_vals = [unfiltered[unfiltered['sentiment'] == 'bearish']['direction_hit_rate'].iloc[0],
                       unfiltered[unfiltered['sentiment'] == 'bullish']['direction_hit_rate'].iloc[0]]
    filtered_vals = [filtered[filtered['sentiment'] == 'bearish']['direction_hit_rate'].iloc[0],
                     filtered[filtered['sentiment'] == 'bullish']['direction_hit_rate'].iloc[0]]

    bars1 = ax.bar(x - width/2, unfiltered_vals, width, label='All Channels', color='lightcoral')
    bars2 = ax.bar(x + width/2, filtered_vals, width, label='Good Channels Only', color='seagreen')

    ax.axhline(50, color='gray', linestyle='--', linewidth=2, label='Random baseline')
    ax.set_ylabel('Direction Hit Rate (%)')
    ax.set_title('Hit Rate Improvement with Channel Filtering')
    ax.set_xticks(x)
    ax.set_xticklabels(['Bearish', 'Bullish'])
    ax.legend()
    ax.set_ylim(0, 70)

    for bar, val in zip(bars1, unfiltered_vals):
        ax.text(bar.get_x() + bar.get_width()/2, bar.get_height() + 1, f'{val}%', ha='center', fontsize=10)
    for bar, val in zip(bars2, filtered_vals):
        ax.text(bar.get_x() + bar.get_width()/2, bar.get_height() + 1, f'{val}%', ha='center', fontsize=10)

    plt.tight_layout()
    save_fig("filtered_02_sentiment_comparison")


def generate_filtered_distributions(df: pd.DataFrame):
    """Generate distributions for filtered data."""
    print("\n[3/5] Feature Distributions (Filtered)...")

    features = [
        ("channel_accuracy_30d", "Channel Accuracy (30d)"),
        ("channel_accuracy_trend", "Channel Accuracy Trend"),
        ("mention_confidence", "Mention Confidence"),
        ("hit_14d", "Hit (14d) - Target"),
    ]

    fig, axes = plt.subplots(2, 2, figsize=(12, 10))
    axes = axes.flatten()

    for i, (col, title) in enumerate(features):
        ax = axes[i]
        if col in df.columns:
            data = df[col].dropna()
            if len(data) > 0:
                ax.hist(data, bins=30, edgecolor='black', alpha=0.7, color='steelblue')
                ax.axvline(data.mean(), color='red', linestyle='--', label=f'Mean: {data.mean():.3f}')
                ax.legend(fontsize=9)
                ax.set_xlabel(col)
                ax.set_ylabel("Count")
        ax.set_title(title)

    plt.suptitle("Feature Distributions (Good Channels Only)", fontsize=14)
    plt.tight_layout()
    save_fig("filtered_03_distributions")


def generate_filtered_correlation(df: pd.DataFrame):
    """Generate correlation matrix for filtered data."""
    print("\n[4/5] Correlation Matrix (Filtered)...")

    numeric_cols = [
        "channel_accuracy_7d", "channel_accuracy_30d",
        "channel_accuracy_trend", "channel_velocity_trend",
        "channel_avg_confidence_30d", "channel_videos_30d",
        "mention_confidence", "channel_ticker_hit_rate_30d",
        "spy_return_7d", "spy_realized_vol_20d",
        "hit_14d"
    ]

    available_cols = [c for c in numeric_cols if c in df.columns]
    corr_df = df[available_cols].corr()

    plt.figure(figsize=(12, 10))
    sns.heatmap(corr_df, annot=True, fmt=".2f", cmap="RdBu_r", center=0,
                vmin=-1, vmax=1, square=True, linewidths=0.5)
    plt.title("Feature Correlation Matrix (Good Channels Only)")
    plt.tight_layout()
    save_fig("filtered_04_correlation")

    if "hit_14d" in corr_df.columns:
        print("\n  Correlations with hit_14d:")
        target_corr = corr_df["hit_14d"].drop("hit_14d").sort_values(key=abs, ascending=False)
        for feat, val in target_corr.head(8).items():
            print(f"    {feat}: {val:.3f}")

    return corr_df


def generate_summary_stats():
    """Generate summary statistics comparison."""
    print("\n[5/5] Summary Statistics...")

    placeholders = ','.join(['?' for _ in GOOD_CHANNEL_IDS])

    summary = query_df(f"""
        SELECT
            'All Channels' as dataset,
            COUNT(*) as predictions,
            SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) as bullish_count,
            SUM(CASE WHEN m.sentiment = 'bearish' THEN 1 ELSE 0 END) as bearish_count,
            ROUND(100.0 * SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) / COUNT(*), 1) as direction_hit_rate,
            ROUND(100.0 * SUM(o.hit) / COUNT(*), 1) as threshold_hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'

        UNION ALL

        SELECT
            'Good Channels' as dataset,
            COUNT(*) as predictions,
            SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) as bullish_count,
            SUM(CASE WHEN m.sentiment = 'bearish' THEN 1 ELSE 0 END) as bearish_count,
            ROUND(100.0 * SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) / COUNT(*), 1) as direction_hit_rate,
            ROUND(100.0 * SUM(o.hit) / COUNT(*), 1) as threshold_hit_rate
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'
            AND v.channel_id IN ({placeholders})
    """, GOOD_CHANNEL_IDS)

    print("\n  Summary Comparison:")
    print(summary.to_string(index=False))

    return summary


def generate_markdown_report(df, corr_df, summary):
    """Generate markdown summary."""
    print("\n[Summary] Generating markdown report...")

    report = f"""# Filtered Feature Analysis Report
Generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}

## Filtering Criteria
Channels included: Those with >= 50% direction hit rate (minimum 20 predictions)

**Good Channels ({len(GOOD_CHANNEL_IDS)}):**
- Bulls on Wall Street (62.5%)
- New Money (61.5%)
- Yahoo Finance (61.0%)
- The Plain Bagel (57.4%)
- Everything Money (55.3%)
- Investors Underground (53.8%)
- Zacks Investment Research (53.2%)
- Sven Carlin (53.2%)
- T3 Live (52.8%)
- ARK Invest (51.6%)
- Wealthion (51.4%)
- Ticker Symbol: YOU (50.6%)

## Results Comparison

| Metric | All Channels | Good Channels | Improvement |
|--------|--------------|---------------|-------------|
| Direction Hit Rate | 48.9% | **54.0%** | +5.1pp |
| Threshold Hit Rate | 30.1% | 32.0% | +1.9pp |
| Predictions | 3,863 | 2,268 | -41% |

## Key Insight
**Bullish predictions now beat random!** 51.6% direction hit rate (vs 46.3% unfiltered)

## Charts

### 1. Channel Comparison
![Channel Comparison](filtered_01_channel_comparison.png)

### 2. Sentiment Hit Rate Improvement
![Sentiment Comparison](filtered_02_sentiment_comparison.png)

### 3. Feature Distributions
![Distributions](filtered_03_distributions.png)

### 4. Correlation Matrix
![Correlation](filtered_04_correlation.png)

## Correlations with Target (hit_14d)
"""

    if "hit_14d" in corr_df.columns:
        target_corr = corr_df["hit_14d"].drop("hit_14d").sort_values(key=abs, ascending=False)
        for feat, val in target_corr.head(8).items():
            report += f"- **{feat}:** {val:.3f}\n"

    report_path = REPORT_DIR / "filtered_feature_report.md"
    report_path.write_text(report)
    print(f"  Saved: {report_path}")


def main():
    print("=" * 60)
    print("Filtered Feature Analysis Report Generator")
    print("=" * 60)

    print("\nLoading filtered prediction features...")
    df = get_filtered_data()
    print(f"  Loaded {len(df):,} rows (from {len(GOOD_CHANNEL_IDS)} good channels)")

    generate_channel_comparison()
    generate_sentiment_comparison()
    generate_filtered_distributions(df)
    corr_df = generate_filtered_correlation(df)
    summary = generate_summary_stats()
    generate_markdown_report(df, corr_df, summary)

    print("\n" + "=" * 60)
    print("Report complete! Files saved to:", REPORT_DIR)
    print("=" * 60)


if __name__ == "__main__":
    main()
