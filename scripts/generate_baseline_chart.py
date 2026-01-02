#!/usr/bin/env python3
"""Generate hit rate vs baseline chart for README."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "notebooks"))

import matplotlib.pyplot as plt
from utils import query_df

OUTPUT_DIR = Path(__file__).parent.parent / "docs" / "images"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def get_hit_rates():
    """Calculate overall, bullish, and bearish direction hit rates."""
    df = query_df("""
        SELECT
            m.sentiment,
            COUNT(*) as total,
            SUM(CASE
                WHEN m.sentiment = 'bullish' AND o.excess_return > 0 THEN 1
                WHEN m.sentiment = 'bearish' AND o.excess_return < 0 THEN 1
                ELSE 0
            END) as direction_hits
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 14
            AND NOT (o.ticker_return = 0 AND o.spy_return = 0)
            AND m.ticker != 'SPY'
        GROUP BY m.sentiment
    """)

    bullish = df[df['sentiment'] == 'bullish'].iloc[0] if len(df[df['sentiment'] == 'bullish']) > 0 else None
    bearish = df[df['sentiment'] == 'bearish'].iloc[0] if len(df[df['sentiment'] == 'bearish']) > 0 else None

    total_all = df['total'].sum()
    hits_all = df['direction_hits'].sum()

    return {
        'Overall': (hits_all / total_all * 100) if total_all > 0 else 0,
        'Bullish': (bullish['direction_hits'] / bullish['total'] * 100) if bullish is not None and bullish['total'] > 0 else 0,
        'Bearish': (bearish['direction_hits'] / bearish['total'] * 100) if bearish is not None and bearish['total'] > 0 else 0,
    }


def generate_chart():
    """Generate the hit rate vs baseline chart."""
    print("Generating hit rate baseline chart...")

    rates = get_hit_rates()

    labels = list(rates.keys())
    values = list(rates.values())
    colors = ['#4A90D9', '#5BA55B', '#D94A4A']

    fig, ax = plt.subplots(figsize=(8, 5))

    bars = ax.barh(labels, values, color=colors, height=0.6)

    # 50% baseline
    ax.axvline(x=50, color='gray', linestyle='--', linewidth=2, label='50% (random)')

    # Value labels
    for bar, val in zip(bars, values):
        ax.text(val + 1, bar.get_y() + bar.get_height()/2,
                f'{val:.1f}%', va='center', fontsize=12, fontweight='bold')

    ax.set_xlim(0, 70)
    ax.set_xlabel('Hit Rate (%)', fontsize=12)
    ax.set_title('Prediction Hit Rates vs Random Baseline (14-day window)', fontsize=14)
    ax.legend(loc='lower right')

    # Clean up
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)

    plt.tight_layout()

    output_path = OUTPUT_DIR / "00_hit_rate_baseline.png"
    plt.savefig(output_path, dpi=150, bbox_inches='tight', facecolor='white')
    plt.close()

    print(f"Saved: {output_path}")
    return rates


if __name__ == "__main__":
    rates = generate_chart()
    print("\nHit Rates:")
    for label, rate in rates.items():
        print(f"  {label}: {rate:.1f}%")
