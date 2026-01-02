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
