# Epic 6: ML Pipeline & Signals

## Overview

Train models on prediction features, evaluate with financial metrics, generate buy/sell signals, and backtest strategy performance.

**Status:** Not started

**Dependencies:** E5 (prediction_features table)

---

## E6.1: Training Data Preparation

### Primary Target

**30-day hit** as primary target for MVP:
- Aligns with swing trading focus (1-4 weeks)
- Good balance between signal frequency and reliability
- Enough data points for training

### Data Loading

```python
import pandas as pd
import numpy as np
from sklearn.preprocessing import StandardScaler

def load_training_data(
    db_path: str,
    target_window: int = 30,
    min_date: str = None,
    max_date: str = None,
) -> pd.DataFrame:
    """Load prediction features for training."""

    target_col = f'hit_{target_window}d'

    query = f"""
        SELECT pf.*, o.excess_return
        FROM prediction_features pf
        LEFT JOIN outcomes o ON pf.mention_id = o.mention_id
            AND o.window_days = {target_window}
        WHERE pf.{target_col} IS NOT NULL
    """

    if min_date:
        query += f" AND pf.mention_date >= '{min_date}'"
    if max_date:
        query += f" AND pf.mention_date <= '{max_date}'"

    query += " ORDER BY pf.mention_date"

    df = pd.read_sql(query, db_path)
    return df
```

### Feature Preparation

```python
# Feature columns (from E5)
FEATURE_COLUMNS = [
    # Channel features
    'channel_accuracy_7d',
    'channel_accuracy_30d',
    'channel_accuracy_90d',
    'channel_accuracy_trend',
    'channel_velocity_trend',
    'channel_avg_confidence_30d',
    'channel_videos_30d',
    'channel_unique_tickers_30d',

    # Ticker features
    'ticker_bullish_ratio_30d',
    'ticker_mention_velocity_7d',
    'ticker_weighted_confidence_30d',
    'ticker_hit_rate_30d',
    'ticker_unique_channels_30d',

    # Cross features
    'channel_ticker_hit_rate',
    'channel_ticker_count',

    # Mention features
    'mention_confidence',
    'mention_sentiment_encoded',  # bullish=1, bearish=0

    # Temporal features
    'day_of_week',
    'is_monday',
    'is_friday',
    'day_of_month',
    'is_month_end',
    'is_month_start',

    # Market context
    'spy_return_7d',
    'vxx_close',
]

def prepare_features(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Prepare features for training."""

    # Encode sentiment
    df['mention_sentiment_encoded'] = (df['mention_sentiment'] == 'bullish').astype(int)

    # Extract features
    X = df[FEATURE_COLUMNS].copy()

    # Handle nulls with median imputation
    X = X.fillna(X.median())

    # Target
    y = df['hit_30d'].values

    # Excess returns for financial metrics
    excess_returns = df['excess_return'].values

    return X.values, y, excess_returns
```

---

## E6.2: Walk-Forward Validation

### Purpose

Time-based cross-validation to avoid look-ahead bias.

### Implementation

```python
from typing import List, Tuple
from dataclasses import dataclass

@dataclass
class WalkForwardSplit:
    train_start: str
    train_end: str
    test_start: str
    test_end: str
    train_idx: np.ndarray
    test_idx: np.ndarray

def walk_forward_split(
    df: pd.DataFrame,
    date_col: str = 'mention_date',
    train_months: int = 6,
    test_months: int = 1,
    step_months: int = 1,
) -> List[WalkForwardSplit]:
    """
    Generate walk-forward train/test splits.

    Example with train_months=6, test_months=1, step_months=1:
      Split 1: Train Jan-Jun, Test Jul
      Split 2: Train Feb-Jul, Test Aug
      Split 3: Train Mar-Aug, Test Sep
      ...
    """
    df = df.copy()
    df['_date'] = pd.to_datetime(df[date_col])

    min_date = df['_date'].min()
    max_date = df['_date'].max()

    splits = []
    train_start = min_date

    while True:
        train_end = train_start + pd.DateOffset(months=train_months)
        test_start = train_end
        test_end = test_start + pd.DateOffset(months=test_months)

        if test_end > max_date:
            break

        train_mask = (df['_date'] >= train_start) & (df['_date'] < train_end)
        test_mask = (df['_date'] >= test_start) & (df['_date'] < test_end)

        train_idx = df.index[train_mask].values
        test_idx = df.index[test_mask].values

        if len(train_idx) > 0 and len(test_idx) > 0:
            splits.append(WalkForwardSplit(
                train_start=train_start.strftime('%Y-%m-%d'),
                train_end=train_end.strftime('%Y-%m-%d'),
                test_start=test_start.strftime('%Y-%m-%d'),
                test_end=test_end.strftime('%Y-%m-%d'),
                train_idx=train_idx,
                test_idx=test_idx,
            ))

        train_start += pd.DateOffset(months=step_months)

    return splits
```

### Visualization

```
Timeline: Jan 2023 ─────────────────────────────────── Dec 2024

Split 1: [====== TRAIN ======][TEST]
         Jan-Jun 2023         Jul 2023

Split 2:      [====== TRAIN ======][TEST]
              Feb-Jul 2023         Aug 2023

Split 3:           [====== TRAIN ======][TEST]
                   Mar-Aug 2023         Sep 2023
...
```

### Tests

- Splits are chronologically ordered
- No overlap between train and test in any split
- Test period always follows train period
- All data points covered across splits

---

## E6.3: Model Suite

### Models

```python
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from xgboost import XGBClassifier

def get_models() -> dict:
    """Get model suite for evaluation."""

    return {
        'logistic': LogisticRegression(
            max_iter=1000,
            class_weight='balanced',
            random_state=42,
        ),

        'random_forest': RandomForestClassifier(
            n_estimators=100,
            max_depth=10,
            min_samples_leaf=5,
            class_weight='balanced',
            random_state=42,
            n_jobs=-1,
        ),

        'gradient_boosting': GradientBoostingClassifier(
            n_estimators=100,
            max_depth=5,
            learning_rate=0.1,
            random_state=42,
        ),

        'xgboost': XGBClassifier(
            n_estimators=100,
            max_depth=5,
            learning_rate=0.1,
            scale_pos_weight=1,  # Adjust based on class imbalance
            random_state=42,
            use_label_encoder=False,
            eval_metric='logloss',
            n_jobs=-1,
        ),
    }
```

### Hyperparameter Tuning (Future)

```python
from sklearn.model_selection import GridSearchCV

PARAM_GRIDS = {
    'xgboost': {
        'n_estimators': [50, 100, 200],
        'max_depth': [3, 5, 7],
        'learning_rate': [0.05, 0.1, 0.2],
    },
    'random_forest': {
        'n_estimators': [50, 100, 200],
        'max_depth': [5, 10, 15],
        'min_samples_leaf': [3, 5, 10],
    },
}

# Note: Use time-series CV, not random splits
# from sklearn.model_selection import TimeSeriesSplit
```

---

## E6.4: Model Evaluation

### Classification Metrics

```python
from sklearn.metrics import (
    accuracy_score,
    precision_score,
    recall_score,
    f1_score,
    roc_auc_score,
    confusion_matrix,
)

def evaluate_classification(y_true: np.ndarray, y_pred: np.ndarray, y_proba: np.ndarray) -> dict:
    """Standard classification metrics."""

    return {
        'accuracy': accuracy_score(y_true, y_pred),
        'precision': precision_score(y_true, y_pred, zero_division=0),
        'recall': recall_score(y_true, y_pred, zero_division=0),
        'f1': f1_score(y_true, y_pred, zero_division=0),
        'auc_roc': roc_auc_score(y_true, y_proba) if len(np.unique(y_true)) > 1 else 0,
        'confusion_matrix': confusion_matrix(y_true, y_pred).tolist(),
    }
```

### Financial Metrics (More Important)

```python
@dataclass
class FinancialMetrics:
    total_signals: int
    win_rate: float
    avg_excess_return: float
    total_excess_return: float
    sharpe_ratio: float
    max_drawdown: float
    profit_factor: float

def evaluate_financial(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    excess_returns: np.ndarray,
) -> FinancialMetrics:
    """
    Evaluate model with financial metrics.

    Only considers predictions where model predicts "hit" (y_pred=1).
    """

    # Filter to positive predictions (signals)
    signaled = y_pred == 1

    if signaled.sum() == 0:
        return FinancialMetrics(
            total_signals=0,
            win_rate=0,
            avg_excess_return=0,
            total_excess_return=0,
            sharpe_ratio=0,
            max_drawdown=0,
            profit_factor=0,
        )

    # Metrics on signaled predictions
    signal_actuals = y_true[signaled]
    signal_returns = excess_returns[signaled]

    # Win rate: % of signals that were actually hits
    win_rate = signal_actuals.mean()

    # Return metrics
    avg_excess = signal_returns.mean()
    total_excess = signal_returns.sum()

    # Sharpe ratio (simplified)
    sharpe = signal_returns.mean() / signal_returns.std() if signal_returns.std() > 0 else 0

    # Max drawdown
    cumulative = np.cumsum(signal_returns)
    running_max = np.maximum.accumulate(cumulative)
    drawdowns = running_max - cumulative
    max_drawdown = drawdowns.max() if len(drawdowns) > 0 else 0

    # Profit factor: gross profits / gross losses
    gains = signal_returns[signal_returns > 0].sum()
    losses = abs(signal_returns[signal_returns < 0].sum())
    profit_factor = gains / losses if losses > 0 else float('inf')

    return FinancialMetrics(
        total_signals=signaled.sum(),
        win_rate=win_rate,
        avg_excess_return=avg_excess,
        total_excess_return=total_excess,
        sharpe_ratio=sharpe,
        max_drawdown=max_drawdown,
        profit_factor=profit_factor,
    )
```

### Combined Evaluation

```python
def evaluate_model(
    model,
    X_test: np.ndarray,
    y_test: np.ndarray,
    excess_returns: np.ndarray,
) -> dict:
    """Full model evaluation."""

    y_pred = model.predict(X_test)
    y_proba = model.predict_proba(X_test)[:, 1]

    classification = evaluate_classification(y_test, y_pred, y_proba)
    financial = evaluate_financial(y_test, y_pred, excess_returns)

    return {
        'classification': classification,
        'financial': financial.__dict__,
    }
```

---

## E6.5: Backtesting Framework

### Simple Backtest

```python
@dataclass
class Trade:
    date: str
    ticker: str
    direction: str  # 'long' or 'short'
    confidence: float
    excess_return: float
    pnl: float

@dataclass
class BacktestResult:
    initial_capital: float
    final_capital: float
    total_return: float
    total_trades: int
    winning_trades: int
    losing_trades: int
    win_rate: float
    avg_pnl: float
    sharpe: float
    max_drawdown: float
    equity_curve: List[float]
    trades: List[Trade]

def simple_backtest(
    signals_df: pd.DataFrame,
    initial_capital: float = 100000,
    position_size_pct: float = 0.1,
    max_positions_per_day: int = 5,
) -> BacktestResult:
    """
    Simple backtest simulation.

    signals_df columns:
        - mention_date
        - ticker
        - direction ('long' or 'short')
        - confidence
        - actual_excess_return
    """

    signals_df = signals_df.sort_values('mention_date')

    capital = initial_capital
    equity_curve = [capital]
    trades = []

    for date, day_signals in signals_df.groupby('mention_date'):
        # Take top N signals by confidence
        top_signals = day_signals.nlargest(max_positions_per_day, 'confidence')

        day_pnl = 0
        for _, signal in top_signals.iterrows():
            position_size = capital * position_size_pct

            # Long profits from positive excess, short from negative
            if signal['direction'] == 'long':
                pnl = position_size * signal['actual_excess_return']
            else:
                pnl = position_size * (-signal['actual_excess_return'])

            day_pnl += pnl

            trades.append(Trade(
                date=date,
                ticker=signal['ticker'],
                direction=signal['direction'],
                confidence=signal['confidence'],
                excess_return=signal['actual_excess_return'],
                pnl=pnl,
            ))

        capital += day_pnl
        equity_curve.append(capital)

    # Calculate summary metrics
    pnls = [t.pnl for t in trades]
    winning = [p for p in pnls if p > 0]
    losing = [p for p in pnls if p <= 0]

    # Max drawdown
    peak = initial_capital
    max_dd = 0
    for value in equity_curve:
        if value > peak:
            peak = value
        dd = (peak - value) / peak
        max_dd = max(max_dd, dd)

    return BacktestResult(
        initial_capital=initial_capital,
        final_capital=capital,
        total_return=(capital - initial_capital) / initial_capital,
        total_trades=len(trades),
        winning_trades=len(winning),
        losing_trades=len(losing),
        win_rate=len(winning) / len(trades) if trades else 0,
        avg_pnl=np.mean(pnls) if pnls else 0,
        sharpe=np.mean(pnls) / np.std(pnls) if pnls and np.std(pnls) > 0 else 0,
        max_drawdown=max_dd,
        equity_curve=equity_curve,
        trades=trades,
    )
```

### Notes

- Simple version for pipeline validation
- Sophisticated backtest with position tracking in E7 notebooks
- Does not account for transaction costs, slippage, or overlapping positions

---

## E6.6: Signal Generation

### Signal Schema

```sql
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mention_id INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  direction TEXT NOT NULL,  -- 'long' or 'short'
  confidence REAL NOT NULL,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  generated_at TEXT NOT NULL,

  -- Outcome tracking (filled later)
  actual_hit INTEGER,
  actual_excess_return REAL,
  outcome_updated_at TEXT,

  UNIQUE(mention_id, model_version),
  FOREIGN KEY (mention_id) REFERENCES mentions(id)
);

CREATE INDEX IF NOT EXISTS idx_signals_date ON signals(generated_at);
CREATE INDEX IF NOT EXISTS idx_signals_ticker ON signals(ticker);
CREATE INDEX IF NOT EXISTS idx_signals_model ON signals(model_version);
```

### Signal Generation

```python
@dataclass
class Signal:
    mention_id: int
    ticker: str
    channel_id: str
    direction: str  # 'long' or 'short'
    confidence: float
    mention_date: str
    model_name: str
    model_version: str

def generate_signals(
    model,
    features_df: pd.DataFrame,
    model_name: str,
    model_version: str,
    threshold: float = 0.5,
) -> List[Signal]:
    """Generate signals from model predictions."""

    # Prepare features
    X = features_df[FEATURE_COLUMNS].fillna(features_df[FEATURE_COLUMNS].median())
    X['mention_sentiment_encoded'] = (features_df['mention_sentiment'] == 'bullish').astype(int)

    # Get prediction probabilities
    proba = model.predict_proba(X.values)[:, 1]

    signals = []
    for idx, (_, row) in enumerate(features_df.iterrows()):
        if proba[idx] >= threshold:
            # Model predicts hit
            # Long if bullish predicted to hit, short if bearish predicted to hit
            direction = 'long' if row['mention_sentiment'] == 'bullish' else 'short'

            signals.append(Signal(
                mention_id=row['mention_id'],
                ticker=row['ticker'],
                channel_id=row['channel_id'],
                direction=direction,
                confidence=float(proba[idx]),
                mention_date=row['mention_date'],
                model_name=model_name,
                model_version=model_version,
            ))

    return signals
```

### Save Signals

```python
def save_signals(signals: List[Signal], db_path: str) -> int:
    """Save signals to database."""

    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()

    saved = 0
    for signal in signals:
        try:
            cursor.execute("""
                INSERT INTO signals (
                    mention_id, ticker, direction, confidence,
                    model_name, model_version, generated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                signal.mention_id,
                signal.ticker,
                signal.direction,
                signal.confidence,
                signal.model_name,
                signal.model_version,
                datetime.now().isoformat(),
            ))
            saved += 1
        except sqlite3.IntegrityError:
            # Duplicate signal for this mention/model version
            pass

    conn.commit()
    conn.close()

    return saved
```

---

## E6.7: Signal Filtering

### Filter Rules

```python
@dataclass
class FilterConfig:
    min_confidence: float = 0.6
    max_signals_per_day: int = 5
    max_signals_per_ticker: int = 1
    min_channel_accuracy: float = 0.5  # Only signals from accurate channels
    excluded_tickers: List[str] = None  # Blacklist

def filter_signals(
    signals: List[Signal],
    features_df: pd.DataFrame,
    config: FilterConfig,
) -> List[Signal]:
    """Filter signals to actionable subset."""

    # Create lookup for channel accuracy
    channel_accuracy = features_df.set_index('mention_id')['channel_accuracy_30d'].to_dict()

    filtered = []

    # Filter by confidence
    signals = [s for s in signals if s.confidence >= config.min_confidence]

    # Filter by channel accuracy
    signals = [s for s in signals
               if channel_accuracy.get(s.mention_id, 0) >= config.min_channel_accuracy]

    # Filter excluded tickers
    if config.excluded_tickers:
        signals = [s for s in signals if s.ticker not in config.excluded_tickers]

    # Group by date and apply limits
    by_date = defaultdict(list)
    for s in signals:
        by_date[s.mention_date].append(s)

    for date, day_signals in by_date.items():
        # Sort by confidence descending
        day_signals.sort(key=lambda s: s.confidence, reverse=True)

        # Limit per ticker
        seen_tickers = set()
        ticker_filtered = []

        for s in day_signals:
            ticker_count = sum(1 for t in ticker_filtered if t.ticker == s.ticker)
            if ticker_count < config.max_signals_per_ticker:
                if s.ticker not in seen_tickers or config.max_signals_per_ticker > 1:
                    ticker_filtered.append(s)
                    seen_tickers.add(s.ticker)

            if len(ticker_filtered) >= config.max_signals_per_day:
                break

        filtered.extend(ticker_filtered)

    return filtered
```

---

## E6.8: Model Persistence

### Save Model

```python
import joblib
import json
from datetime import datetime
from pathlib import Path

def save_model(
    model,
    model_name: str,
    metrics: dict,
    feature_columns: List[str],
    scaler = None,
    output_dir: str = 'models/',
) -> str:
    """Save model with metadata."""

    Path(output_dir).mkdir(parents=True, exist_ok=True)

    version = datetime.now().strftime('%Y%m%d_%H%M%S')
    base_name = f"{model_name}_{version}"

    # Save model
    model_path = f"{output_dir}/{base_name}.joblib"
    joblib.dump(model, model_path)

    # Save scaler if provided
    if scaler:
        scaler_path = f"{output_dir}/{base_name}_scaler.joblib"
        joblib.dump(scaler, scaler_path)

    # Save metadata
    metadata = {
        'model_name': model_name,
        'version': version,
        'trained_at': datetime.now().isoformat(),
        'metrics': metrics,
        'feature_columns': feature_columns,
        'has_scaler': scaler is not None,
    }

    meta_path = f"{output_dir}/{base_name}_meta.json"
    with open(meta_path, 'w') as f:
        json.dump(metadata, f, indent=2)

    return version
```

### Load Model

```python
def load_model(model_dir: str, version: str = None):
    """Load model and metadata."""

    if version is None:
        # Find latest version
        model_files = list(Path(model_dir).glob('*_meta.json'))
        if not model_files:
            raise ValueError(f"No models found in {model_dir}")
        latest = max(model_files, key=lambda p: p.stat().st_mtime)
        version = latest.stem.replace('_meta', '').split('_', 1)[1]
        model_name = latest.stem.replace('_meta', '').split('_', 1)[0]
        base_name = f"{model_name}_{version}"
    else:
        # Find model with this version
        meta_files = list(Path(model_dir).glob(f'*_{version}_meta.json'))
        if not meta_files:
            raise ValueError(f"No model found with version {version}")
        base_name = meta_files[0].stem.replace('_meta', '')

    # Load model
    model_path = f"{model_dir}/{base_name}.joblib"
    model = joblib.load(model_path)

    # Load metadata
    meta_path = f"{model_dir}/{base_name}_meta.json"
    with open(meta_path) as f:
        metadata = json.load(f)

    # Load scaler if exists
    scaler = None
    if metadata.get('has_scaler'):
        scaler_path = f"{model_dir}/{base_name}_scaler.joblib"
        scaler = joblib.load(scaler_path)

    return model, scaler, metadata
```

---

## E6.9: Training Pipeline

### Full Pipeline

```python
def run_training_pipeline(
    db_path: str,
    target_window: int = 30,
    train_months: int = 6,
    test_months: int = 1,
    output_dir: str = 'models/',
) -> dict:
    """
    Full training pipeline:
    1. Load data
    2. Prepare features
    3. Walk-forward validation
    4. Evaluate all models
    5. Select best
    6. Retrain on full data
    7. Save
    """

    print("Loading training data...")
    df = load_training_data(db_path, target_window=target_window)
    print(f"Loaded {len(df)} samples")

    # Prepare features
    print("Preparing features...")
    X, y, excess_returns = prepare_features(df)

    # Scale features
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    # Walk-forward splits
    print("Creating walk-forward splits...")
    splits = walk_forward_split(df, train_months=train_months, test_months=test_months)
    print(f"Created {len(splits)} splits")

    # Evaluate each model
    models = get_models()
    results = {}

    for model_name, model in models.items():
        print(f"\nEvaluating {model_name}...")

        split_results = []
        for i, split in enumerate(splits):
            # Get data for this split
            X_train = X_scaled[split.train_idx]
            X_test = X_scaled[split.test_idx]
            y_train = y[split.train_idx]
            y_test = y[split.test_idx]
            excess_test = excess_returns[split.test_idx]

            # Train
            model.fit(X_train, y_train)

            # Evaluate
            metrics = evaluate_model(model, X_test, y_test, excess_test)
            split_results.append(metrics)

        # Aggregate across splits
        results[model_name] = aggregate_split_results(split_results)
        print(f"  Sharpe: {results[model_name]['financial']['sharpe']:.3f}")
        print(f"  Win Rate: {results[model_name]['financial']['win_rate']:.3f}")

    # Select best model by Sharpe
    best_model_name = max(results, key=lambda k: results[k]['financial']['sharpe'])
    print(f"\nBest model: {best_model_name}")

    # Retrain on full data
    print("Retraining on full data...")
    best_model = get_models()[best_model_name]
    best_model.fit(X_scaled, y)

    # Save
    print("Saving model...")
    version = save_model(
        best_model,
        best_model_name,
        results[best_model_name],
        FEATURE_COLUMNS,
        scaler=scaler,
        output_dir=output_dir,
    )

    print(f"Saved as version {version}")

    return {
        'best_model': best_model_name,
        'version': version,
        'all_results': results,
    }

def aggregate_split_results(split_results: List[dict]) -> dict:
    """Aggregate metrics across walk-forward splits."""

    financial_keys = ['win_rate', 'avg_excess_return', 'sharpe_ratio', 'total_signals']

    aggregated = {
        'classification': {},
        'financial': {},
    }

    # Average financial metrics
    for key in financial_keys:
        values = [r['financial'][key] for r in split_results if r['financial'][key] is not None]
        aggregated['financial'][key.replace('_ratio', '')] = np.mean(values) if values else 0

    # Sum total signals
    aggregated['financial']['total_signals'] = sum(
        r['financial']['total_signals'] for r in split_results
    )

    return aggregated
```

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E6.1 | Training data loading and preparation |
| E6.2 | Walk-forward validation splits |
| E6.3 | Model suite (Logistic, RF, GB, XGBoost) |
| E6.4 | Classification + financial metrics evaluation |
| E6.5 | Simple backtesting framework |
| E6.6 | Signal generation and storage |
| E6.7 | Signal filtering with configurable rules |
| E6.8 | Model persistence with versioning |
| E6.9 | End-to-end training pipeline |

## Key Decisions

- **30d hit** as primary target (swing trading focus)
- **Walk-forward validation** (no future leakage)
- **XGBoost + sklearn baselines** (proven combination)
- **Financial metrics prioritized** (Sharpe, win rate, excess return)
- **Simple backtest** in pipeline, sophisticated in notebooks
- **Model versioning** with metadata

## Execution Order

1. E6.1-E6.2 - Data prep and validation splits
2. E6.3-E6.4 - Models and evaluation
3. E6.9 - Training pipeline
4. E6.8 - Model persistence
5. E6.6-E6.7 - Signal generation and filtering
6. E6.5 - Backtesting

## Dependencies

- E5: `prediction_features` table
- E3: `outcomes` table for excess returns
- Python packages: sklearn, xgboost, pandas, numpy, joblib
