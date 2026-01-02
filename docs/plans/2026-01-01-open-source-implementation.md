# Open Source Release Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prepare and publish the Alpha project as `youtube-stock-signals` on GitHub.

**Architecture:** Rewrite README with neutral tone, add missing files (LICENSE, CONTRIBUTING.md), generate hero chart, update package.json, create public GitHub repo.

**Tech Stack:** Python/matplotlib for chart, Markdown for docs, gh CLI for repo creation.

---

## Task 1: Create Hero Chart Script

**Files:**
- Create: `scripts/generate_baseline_chart.py`

**Step 1: Create the chart script**

Create `scripts/generate_baseline_chart.py`:

```python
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
    """Calculate overall, bullish, and bearish hit rates."""
    df = query_df("""
        SELECT
            m.sentiment,
            COUNT(*) as total,
            SUM(CASE WHEN o.hit = 1 THEN 1 ELSE 0 END) as hits
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        WHERE o.window_days = 14
        GROUP BY m.sentiment
    """)

    bullish = df[df['sentiment'] == 'bullish'].iloc[0] if len(df[df['sentiment'] == 'bullish']) > 0 else None
    bearish = df[df['sentiment'] == 'bearish'].iloc[0] if len(df[df['sentiment'] == 'bearish']) > 0 else None

    total_all = df['total'].sum()
    hits_all = df['hits'].sum()

    return {
        'Overall': (hits_all / total_all * 100) if total_all > 0 else 0,
        'Bullish': (bullish['hits'] / bullish['total'] * 100) if bullish is not None and bullish['total'] > 0 else 0,
        'Bearish': (bearish['hits'] / bearish['total'] * 100) if bearish is not None and bearish['total'] > 0 else 0,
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
```

**Step 2: Run the script to generate the chart**

Run: `ALPHA_DB_PATH=data/alpha.db .venv/bin/python scripts/generate_baseline_chart.py`

Expected: Chart saved to `docs/images/00_hit_rate_baseline.png`

**Step 3: Verify the image was created**

Run: `ls -la docs/images/00_hit_rate_baseline.png`

Expected: File exists with non-zero size

**Step 4: Commit**

```bash
git add scripts/generate_baseline_chart.py docs/images/00_hit_rate_baseline.png
git commit -m "feat: add hero chart showing hit rates vs baseline"
```

---

## Task 2: Rewrite README.md

**Files:**
- Modify: `README.md`

**Step 1: Replace README with neutral version**

Replace entire contents of `README.md` with:

```markdown
# youtube-stock-signals

An experiment testing whether stock predictions from YouTube financial channels contain tradeable signals.

**Result:** No statistically significant predictive signal was found.

## Summary

![Hit Rate vs Baseline](docs/images/00_hit_rate_baseline.png)

This project scraped 22 YouTube financial channels, extracted stock predictions using a local LLM, and validated them against actual price movements. Predictions clustered around the 50% random baseline, with no signal surviving out-of-sample validation.

## Hypothesis

> Can YouTube financial influencers' stock predictions be used to generate excess returns over the S&P 500?

The experiment tested whether:
1. Aggregated predictions could identify outperforming/underperforming stocks
2. Some channels have persistent predictive skill
3. Bearish predictions are more reliable than bullish ones

## Methodology

```
YouTube Videos -> LLM Extraction -> Stock Mentions -> Price Validation -> Feature Engineering
```

**Dataset:**
- Time period: October - December 2025 (3 months)
- Channels: 22 YouTube financial channels
- Predictions: ~4,300 validated outcomes
- Sentiment split: ~70% bullish, ~30% bearish

**Validation:**
- Training: October - November 2025 (channel selection)
- Validation: December 2025 (out-of-sample testing)
- A prediction is a "hit" if excess return vs SPY exceeds a volatility-adjusted threshold

## Results

### Overall Hit Rates

| Metric | All Channels | Filtered* |
|--------|--------------|-----------|
| Overall | 48.9% | 54.0% |
| Bullish | 46.3% | 51.6% |
| Bearish | 55.2% | 59.8% |

*Channels with >50% hit rate in training period

### Time-Split Validation

| Signal | Training (Oct-Nov) | Validation (Dec) | Significance |
|--------|-------------------|------------------|--------------|
| Bearish | 64.5% | 52.5% | z=0.77 (not significant) |
| Bullish | 50.2% | 48.5% | Not significant |

The bearish signal that appeared in training did not persist in validation.

### Channel Performance

![Channel Comparison](docs/images/filtered_01_channel_comparison.png)

| Channel | Training | Validation | Persisted? |
|---------|----------|------------|------------|
| New Money | 62.0% | 60.0% | Yes |
| Everything Money | 54.0% | 58.1% | Yes |
| Investors Underground | 54.0% | 53.3% | Yes |
| Sven Carlin | 54.1% | 52.4% | Yes |
| T3 Live | 53.2% | 52.0% | Yes |
| Wealthion | 54.4% | 47.5% | No |
| Zacks Investment Research | 66.7% | 46.3% | No |
| ARK Invest | 56.1% | 40.7% | No |
| Alpha Trends | 53.3% | 37.2% | No |

5 of 10 filtered channels maintained >50% in validation, but none showed statistically significant edge.

### Feature Analysis

![Sentiment Comparison](docs/images/filtered_02_sentiment_comparison.png)

![Feature Distributions](docs/images/02_feature_distributions.png)

![Correlation Matrix](docs/images/03_correlation_matrix.png)

Strongest correlations with 14-day hit rate:
- SPY Realized Volatility (20d): 0.15
- SPY Return (7d): -0.13
- Channel Accuracy (30d): 0.06

All correlations are weak.

## Conclusions

1. No reliable signal - predictions do not contain alpha that survives validation
2. Selection bias - past channel performance does not predict future performance
3. Bullish calls cluster around random baseline
4. Bearish edge in training was an artifact of in-sample optimization
5. 3 months of data is insufficient for strong conclusions

## Technical Stack

- Runtime: Node.js + TypeScript
- Workflow: Temporal.io
- Database: SQLite
- LLM: Ollama (Mistral)
- Price Data: Tiingo API
- Analysis: Python + Pandas + Matplotlib

## Project Structure

```
youtube-stock-signals/
├── src/
│   ├── activities/      # Temporal activities
│   ├── workflows/       # Temporal workflows
│   ├── db/              # Database schema
│   └── config/          # Configuration
├── scripts/             # Analysis scripts
├── notebooks/           # Marimo notebooks
├── docs/images/         # Charts
└── data/                # SQLite database (gitignored)
```

## Setup

### Prerequisites

- Node.js 22+
- Python 3.11+
- Temporal server
- Ollama with a model installed
- Tiingo API key

### Installation

```bash
npm install

python -m venv .venv
source .venv/bin/activate
pip install pandas matplotlib seaborn

cp .env.example .env
# Add TIINGO_API_KEY to .env
```

### Running

```bash
# Start Temporal worker
npm run worker

# Run daily pipeline
npm run workflow:daily

# Generate analysis charts
ALPHA_DB_PATH=data/alpha.db .venv/bin/python scripts/generate_feature_report.py
```

## License

MIT
```

**Step 2: Verify line count**

Run: `wc -l README.md`

Expected: ~150 lines

**Step 3: Commit**

```bash
git add README.md
git commit -m "docs: rewrite README with neutral tone for open source release"
```

---

## Task 3: Create LICENSE File

**Files:**
- Create: `LICENSE`

**Step 1: Create MIT license file**

Create `LICENSE`:

```
MIT License

Copyright (c) 2025 Mark Avdi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**Step 2: Commit**

```bash
git add LICENSE
git commit -m "docs: add MIT license"
```

---

## Task 4: Create CONTRIBUTING.md

**Files:**
- Create: `CONTRIBUTING.md`

**Step 1: Create contributing guide**

Create `CONTRIBUTING.md`:

```markdown
# Contributing

This project documents a completed experiment with negative results. The codebase is shared for transparency and educational purposes.

## Bug Reports

If you find issues with the code or documentation, please open an issue.

## Pull Requests

Contributions welcome for:
- Documentation improvements
- Bug fixes
- Analysis enhancements

## Development

### Prerequisites

- Node.js 22+
- Python 3.11+

### Setup

```bash
npm install
npm run build
```

### Running Tests

```bash
npm test
```

### Code Style

The project uses ESLint and Prettier:

```bash
npm run lint
```

## Questions

Open an issue for questions about the methodology or results.
```

**Step 2: Commit**

```bash
git add CONTRIBUTING.md
git commit -m "docs: add contributing guide"
```

---

## Task 5: Update package.json

**Files:**
- Modify: `package.json`

**Step 1: Update package.json fields**

Edit `package.json` to change:
- `"name": "alpha"` -> `"name": "youtube-stock-signals"`
- `"license": "ISC"` -> `"license": "MIT"`
- Add `"description": "Experiment testing whether YouTube financial channel predictions contain tradeable signals"`
- Add `"repository"` field
- Add `"author": "Mark Avdi"`

The updated fields should be:

```json
{
  "name": "youtube-stock-signals",
  "version": "0.0.1",
  "description": "Experiment testing whether YouTube financial channel predictions contain tradeable signals",
  "author": "Mark Avdi",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/mavdi/youtube-stock-signals.git"
  },
  ...
}
```

**Step 2: Verify JSON is valid**

Run: `node -e "require('./package.json')"`

Expected: No output (valid JSON)

**Step 3: Commit**

```bash
git add package.json
git commit -m "chore: update package.json for open source release"
```

---

## Task 6: Create GitHub Repository

**Step 1: Create public repository**

Run:
```bash
gh repo create youtube-stock-signals --public --description "Experiment testing whether YouTube financial channel predictions contain tradeable signals. Result: no statistically significant edge found."
```

Expected: Repository created at `https://github.com/mavdi/youtube-stock-signals`

**Step 2: Add as remote**

Run:
```bash
git remote add public https://github.com/mavdi/youtube-stock-signals.git
```

**Step 3: Push branch**

Run:
```bash
git push -u public feature/open-source-release
```

---

## Task 7: Final Review and Merge

**Step 1: Create PR or merge directly**

Option A - Create PR:
```bash
gh pr create --repo mavdi/youtube-stock-signals --title "Initial open source release" --body "Prepare project for public release with neutral README, MIT license, and contributing guide."
```

Option B - Push main directly:
```bash
git checkout main
git merge feature/open-source-release
git push public main
```

**Step 2: Verify repository is live**

Run: `gh repo view mavdi/youtube-stock-signals --web`

Expected: Opens browser to the public repository
