# Alpha: YouTube Sentiment Trading Signal Experiment

**Status: Experiment Complete - Negative Result**

This project was an experiment to determine whether sentiment signals extracted from YouTube financial channels contain actionable, tradeable alpha. After rigorous analysis, **the results were negative** - no statistically significant predictive signal was found that held up in out-of-sample validation.

## The Hypothesis

> Can YouTube financial influencers' stock predictions (bullish/bearish calls) be used to generate excess returns over the S&P 500?

Many YouTube channels make explicit stock predictions. This project tested whether:
1. Aggregating these predictions could identify stocks that outperform/underperform
2. Some channels have genuine predictive skill that persists over time
3. Bearish predictions might be more reliable than bullish ones

## Methodology

### Data Pipeline

```
YouTube Videos -> LLM Extraction -> Stock Mentions -> Price Validation -> Feature Engineering
```

1. **Scraping**: Collected videos from 22 financial YouTube channels
2. **Extraction**: Used Ollama (local LLM) to extract stock mentions with sentiment (bullish/bearish) and confidence scores
3. **Price Data**: Fetched historical prices from Tiingo API
4. **Validation**: Calculated outcomes at multiple windows (7, 14, 30, 90, 180 days)
5. **Hit Definition**: A prediction is a "hit" if excess return vs SPY exceeds a volatility-adjusted threshold

### Dataset

- **Time Period**: October - December 2025 (3 months)
- **Channels Analyzed**: 22 YouTube financial channels
- **Total Predictions**: ~4,300 validated outcomes
- **Sentiment Split**: ~70% bullish, ~30% bearish

### Validation Approach

Proper time-split validation was used to avoid lookahead bias:
- **Training Period**: October - November 2025 (channel selection)
- **Validation Period**: December 2025 (out-of-sample testing)

## Results

### Overall Hit Rates

| Metric | All Channels | "Good" Channels* |
|--------|--------------|------------------|
| Direction Hit Rate | 48.9% | 54.0% |
| Bullish Hit Rate | 46.3% | 51.6% |
| Bearish Hit Rate | 55.2% | 59.8% |

*Channels with >50% hit rate in training period

### Time-Split Validation (The Critical Test)

| Signal | Training (Oct-Nov) | Validation (Dec) | Statistical Significance |
|--------|-------------------|------------------|--------------------------|
| Bearish | 64.5% | 52.5% | **Not significant** (z=0.77) |
| Bullish | 50.2% | 48.5% | Not significant |

**The bearish signal that appeared strong in training collapsed in out-of-sample validation.**

### Channel Performance

![Channel Comparison](docs/images/filtered_01_channel_comparison.png)

Only 5 of 10 "good" channels maintained >50% hit rate in validation:

| Channel | Training | Validation | Held Up? |
|---------|----------|------------|----------|
| New Money | 62.0% | 60.0% | Yes |
| Everything Money | 54.0% | 58.1% | Yes |
| Investors Underground | 54.0% | 53.3% | Yes |
| Sven Carlin | 54.1% | 52.4% | Yes |
| T3 Live | 53.2% | 52.0% | Yes |
| Wealthion | 54.4% | 47.5% | No |
| Zacks Investment Research | 66.7% | 46.3% | No |
| ARK Invest | 56.1% | 40.7% | No |
| Alpha Trends | 53.3% | 37.2% | No |

### Feature Correlations with Hit Rate

![Correlation Matrix](docs/images/03_correlation_matrix.png)

Strongest correlations with 14-day hit:
- SPY Realized Volatility (20d): 0.15
- SPY Return (7d): -0.13
- Channel Accuracy (30d): 0.06

All correlations are weak, suggesting limited predictive power from available features.

### Sentiment Improvement with Filtering

![Sentiment Comparison](docs/images/filtered_02_sentiment_comparison.png)

While filtering to "good" channels improved apparent hit rates, this improvement did not persist out-of-sample.

## Conclusions

1. **No reliable signal exists** - YouTube sentiment predictions do not contain tradeable alpha that survives proper validation

2. **Selection bias is real** - Selecting channels based on past performance (even recent past) does not predict future performance

3. **Bullish calls are noise** - Aggregate bullish predictions perform at or below random baseline

4. **Bearish signals are unstable** - The apparent bearish edge was an artifact of in-sample optimization

5. **3 months is insufficient** - Would need 12+ months of data to draw stronger conclusions

## Why This Matters

This project demonstrates:
- The importance of proper out-of-sample validation
- How easy it is to find spurious patterns in financial data
- Why most retail trading "edges" disappear under scrutiny
- The value of publishing negative results

## Technical Stack

- **Runtime**: Node.js + TypeScript
- **Workflow**: Temporal.io for pipeline orchestration
- **Database**: SQLite
- **LLM**: Ollama (local inference with Mistral)
- **Price Data**: Tiingo API
- **Analysis**: Python + Pandas + Matplotlib

## Project Structure

```
alpha/
├── src/
│   ├── activities/      # Temporal activities (scraping, extraction, pricing)
│   ├── workflows/       # Temporal workflows (daily pipeline, backfill)
│   ├── db/              # Database schema and queries
│   └── config/          # Environment configuration
├── scripts/
│   ├── generate_feature_report.py    # Feature analysis charts
│   └── generate_filtered_report.py   # Filtered analysis charts
├── notebooks/           # Marimo notebooks for exploration
├── docs/
│   └── images/          # Charts for this README
└── data/                # SQLite database (gitignored)
```

## Running the Project

### Prerequisites

- Node.js 18+
- Python 3.11+
- Temporal server (local or cloud)
- Ollama with a model installed
- Tiingo API key (free tier works)

### Setup

```bash
# Install dependencies
npm install

# Create Python venv for notebooks
python -m venv .venv
source .venv/bin/activate
pip install pandas matplotlib seaborn plotly

# Configure environment
cp .env.example .env
# Edit .env with your TIINGO_API_KEY
```

### Running the Pipeline

```bash
# Start Temporal worker
npm run worker

# Run daily pipeline
npm run workflow:daily

# Run backfill
npm run workflow:backfill
```

### Running Analysis

```bash
# Generate feature analysis report
ALPHA_DB_PATH=data/alpha.db .venv/bin/python scripts/generate_feature_report.py

# Generate filtered analysis report
ALPHA_DB_PATH=data/alpha.db .venv/bin/python scripts/generate_filtered_report.py

# Output in reports/ directory
```

## Lessons Learned

1. **Always validate out-of-sample** - In-sample performance is meaningless
2. **Be skeptical of "edges"** - Most apparent patterns are noise
3. **Publish negative results** - They're valuable for the community
4. **Simple baselines matter** - Compare to random (50%) before getting excited
5. **Statistical significance is essential** - Small samples can show large effects by chance

## License

MIT

## Author

Mark Avdi - An experiment in quantitative humility.

---

*"The first principle is that you must not fool yourself - and you are the easiest person to fool."* - Richard Feynman
