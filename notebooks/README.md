# Alpha Notebooks

Marimo notebooks for exploring the Alpha trading signals pipeline.

## Setup

```bash
cd notebooks
python -m venv .venv
source .venv/bin/activate  # or .venv\Scripts\activate on Windows
pip install -e .
```

## Running Notebooks

```bash
# Run individual notebook
marimo run 01_data_overview.py

# Edit notebook (opens in browser)
marimo edit 01_data_overview.py
```

## Notebooks

### Phase 1: Exploratory (Pre-ML)

| Notebook | Purpose |
|----------|---------|
| `01_data_overview.py` | Volume, coverage, gaps, data quality |
| `02_channel_analysis.py` | Channel leaderboard, accuracy trends, rankings |
| `03_feature_analysis.py` | Feature distributions, correlations, cold-start |
| `04_signal_validation.py` | Baseline rates, calibration, decision rules |

### Phase 2: ML-Dependent (After E6)

Coming soon:
- `05_ticker_analysis.py`
- `06_time_series.py`
- `07_backtest.py`
- `08_signal_exploration.py`

## Database

Notebooks read from `data/alpha.db` by default. Override with:

```bash
export ALPHA_DB_PATH=/path/to/other.db
```
