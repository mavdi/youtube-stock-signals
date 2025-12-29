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
from e5_features import getFeatureColumnsForWindow

def get_feature_columns(target_window: int = 30) -> list[str]:
    """
    Get feature columns for a specific target window.
    Uses window-matched cross features to avoid signal leakage.
    """
    base_columns = [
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

        # Cross features (count only - rate is window-specific)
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
        'spy_realized_vol_20d',  # Replaced vxx_close (see E5.6)

        # Cold-start indicators
        'channel_is_new',
        'ticker_is_new',
        'channel_sample_size',
    ]

    # Add window-matched cross feature
    return base_columns + [f'channel_ticker_hit_rate_{target_window}d']

def analyze_class_distribution(df: pd.DataFrame, target_col: str = 'hit_30d') -> dict:
    """
    Understand class balance before training.
    ALWAYS run this before training to understand your data.
    """
    total = len(df)
    hits = df[target_col].sum()
    misses = total - hits

    hit_rate = hits / total
    imbalance_ratio = max(hits, misses) / min(hits, misses)

    print(f"Class Distribution for {target_col}:")
    print(f"  Hits:   {hits:,} ({hit_rate:.1%})")
    print(f"  Misses: {misses:,} ({1-hit_rate:.1%})")
    print(f"  Imbalance ratio: {imbalance_ratio:.2f}:1")

    if hit_rate < 0.3 or hit_rate > 0.7:
        print(f"  ⚠️ Significant imbalance detected")

    return {
        'hit_rate': hit_rate,
        'imbalance_ratio': imbalance_ratio,
        'total': total
    }

def prepare_features(
    df: pd.DataFrame,
    target_window: int = 30
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Prepare features for training.

    Returns:
        X: Feature matrix
        y: Target labels
        excess_returns: For financial metrics
        sample_weights: Return-weighted for better profit optimization
    """
    feature_cols = get_feature_columns(target_window)

    # Encode sentiment
    df = df.copy()
    df['mention_sentiment_encoded'] = (df['mention_sentiment'] == 'bullish').astype(int)

    # Extract features
    X = df[feature_cols].copy()

    # Handle nulls with median imputation
    X = X.fillna(X.median())

    # Target
    target_col = f'hit_{target_window}d'
    y = df[target_col].values

    # Excess returns for financial metrics
    excess_returns = df['excess_return'].values

    # Sample weights: weight by |excess_return| to prioritize magnitude
    # This helps the model focus on big wins/losses, not marginal ones
    weights = np.abs(excess_returns)
    weights = weights / weights.mean()  # Normalize
    weights = np.clip(weights, 0.1, 5.0)  # Cap extremes

    return X.values, y, excess_returns, weights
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
    target_window_days: int = 30,  # CRITICAL: outcome maturity buffer
) -> List[WalkForwardSplit]:
    """
    Generate walk-forward train/test splits with outcome maturity buffer.

    CRITICAL: Predictions near the end of training period don't have mature
    outcomes yet. A prediction from June 15 doesn't have a 30d outcome until
    July 15. If training period ends June 30, using that outcome is look-ahead bias.

    Solution: Effective training period ends `target_window_days` before the
    calendar training end date.

    Example with train_months=6, test_months=1, target_window_days=30:
      Calendar: Train Jan-Jun, Test Jul
      Effective: Train Jan-May (predictions through May 31 have outcomes by Jun 30)
    """
    df = df.copy()
    df['_date'] = pd.to_datetime(df[date_col])

    min_date = df['_date'].min()
    max_date = df['_date'].max()

    splits = []
    train_start = min_date

    while True:
        calendar_train_end = train_start + pd.DateOffset(months=train_months)
        test_start = calendar_train_end
        test_end = test_start + pd.DateOffset(months=test_months)

        if test_end > max_date:
            break

        # CRITICAL: Effective training ends `target_window_days` earlier
        # to ensure all training outcomes have matured by calendar_train_end
        effective_train_end = calendar_train_end - pd.DateOffset(days=target_window_days)

        train_mask = (df['_date'] >= train_start) & (df['_date'] < effective_train_end)
        test_mask = (df['_date'] >= test_start) & (df['_date'] < test_end)

        train_idx = df.index[train_mask].values
        test_idx = df.index[test_mask].values

        if len(train_idx) > 0 and len(test_idx) > 0:
            splits.append(WalkForwardSplit(
                train_start=train_start.strftime('%Y-%m-%d'),
                train_end=effective_train_end.strftime('%Y-%m-%d'),  # Effective, not calendar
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

## E6.3b: Baseline Models

### Purpose

Baseline models establish the null hypothesis. If our trained model can't beat these, we have no alpha.

### Implementation

```python
class RandomBaseline:
    """Predict 50/50 randomly. Expected hit rate = base rate."""

    def fit(self, X, y):
        self.base_rate = y.mean()
        return self

    def predict(self, X):
        return np.random.binomial(1, 0.5, size=len(X))

    def predict_proba(self, X):
        return np.full((len(X), 2), 0.5)


class AlwaysBullishBaseline:
    """Always predict hit. Tests if bulls outperform bears."""

    def fit(self, X, y):
        return self

    def predict(self, X):
        return np.ones(len(X))

    def predict_proba(self, X):
        return np.column_stack([np.zeros(len(X)), np.ones(len(X))])


class MarketMomentumBaseline:
    """
    Predict based on recent SPY return.
    Hit if momentum matches sentiment direction.
    """

    def __init__(self, spy_col_idx: int, sentiment_col_idx: int, threshold: float = 0):
        self.spy_col_idx = spy_col_idx
        self.sentiment_col_idx = sentiment_col_idx
        self.threshold = threshold

    def fit(self, X, y):
        return self

    def predict(self, X):
        spy_momentum = X[:, self.spy_col_idx] > self.threshold
        is_bullish = X[:, self.sentiment_col_idx] == 1

        # Bullish + positive momentum = predict hit
        # Bearish + negative momentum = predict hit
        return ((is_bullish & spy_momentum) | (~is_bullish & ~spy_momentum)).astype(int)

    def predict_proba(self, X):
        preds = self.predict(X)
        return np.column_stack([1 - preds, preds])


class PopulationAverageBaseline:
    """
    Predict population base rate for everyone.
    Tests if any individual channel adds value over random.
    """

    def fit(self, X, y):
        self.base_rate = y.mean()
        return self

    def predict(self, X):
        return (np.random.random(len(X)) < self.base_rate).astype(int)

    def predict_proba(self, X):
        return np.column_stack([
            np.full(len(X), 1 - self.base_rate),
            np.full(len(X), self.base_rate)
        ])


def get_baseline_models(feature_columns: list[str]) -> dict:
    """Get baseline models for evaluation."""

    # Find column indices for momentum baseline
    spy_idx = feature_columns.index('spy_return_7d')
    sentiment_idx = feature_columns.index('mention_sentiment_encoded')

    return {
        'random': RandomBaseline(),
        'always_bullish': AlwaysBullishBaseline(),
        'market_momentum': MarketMomentumBaseline(spy_idx, sentiment_idx),
        'population_average': PopulationAverageBaseline(),
    }
```

### Interpretation

| Baseline | Beats If... |
|----------|-------------|
| random | Model has any predictive power |
| always_bullish | Model adds value beyond "always bet on bulls" |
| market_momentum | Model captures more than simple momentum |
| population_average | Individual features matter |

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

### Position-Tracking Backtest

The simple backtest above treats each signal independently, but 30-day positions overlap
significantly. A more realistic backtest tracks concurrent positions:

```python
@dataclass
class Position:
    entry_date: str
    exit_date: str  # entry_date + 30 days
    ticker: str
    direction: str
    confidence: float
    size: float  # dollar amount
    expected_return: float  # excess return after 30d

@dataclass
class PositionBacktestResult:
    initial_capital: float
    final_capital: float
    total_return: float
    max_concurrent_positions: int
    avg_concurrent_positions: float
    capital_utilization: float  # avg % of capital deployed
    sharpe: float
    max_drawdown: float
    equity_curve: List[Tuple[str, float]]  # (date, equity)

def position_backtest(
    signals_df: pd.DataFrame,
    initial_capital: float = 100000,
    position_size_pct: float = 0.1,
    max_concurrent_positions: int = 10,
    position_hold_days: int = 30,
) -> PositionBacktestResult:
    """
    Backtest with realistic position tracking.

    Key differences from simple_backtest:
    1. Tracks positions that overlap in time
    2. Enforces max concurrent positions limit
    3. Uses available capital (not total capital) for sizing
    4. Positions resolve after position_hold_days
    """

    signals_df = signals_df.sort_values('mention_date')
    signals_df['mention_date'] = pd.to_datetime(signals_df['mention_date'])

    cash = initial_capital
    positions: List[Position] = []
    equity_curve = []
    concurrent_counts = []

    # Get all unique dates in range
    min_date = signals_df['mention_date'].min()
    max_date = signals_df['mention_date'].max() + pd.Timedelta(days=position_hold_days)
    all_dates = pd.date_range(min_date, max_date, freq='D')

    for current_date in all_dates:
        # 1. Close matured positions
        matured = [p for p in positions
                   if pd.to_datetime(p.exit_date) <= current_date]
        for pos in matured:
            # Realize PnL
            if pos.direction == 'long':
                pnl = pos.size * pos.expected_return
            else:
                pnl = pos.size * (-pos.expected_return)
            cash += pos.size + pnl  # Return principal + profit/loss
            positions.remove(pos)

        # 2. Open new positions from today's signals
        day_signals = signals_df[signals_df['mention_date'] == current_date]
        day_signals = day_signals.nlargest(5, 'confidence')  # Top 5 by confidence

        for _, signal in day_signals.iterrows():
            if len(positions) >= max_concurrent_positions:
                break

            # Size based on available cash
            available = cash
            position_size = min(available * position_size_pct, available)

            if position_size < 1000:  # Min position size
                continue

            positions.append(Position(
                entry_date=current_date.strftime('%Y-%m-%d'),
                exit_date=(current_date + pd.Timedelta(days=position_hold_days)).strftime('%Y-%m-%d'),
                ticker=signal['ticker'],
                direction=signal['direction'],
                confidence=signal['confidence'],
                size=position_size,
                expected_return=signal['actual_excess_return'],
            ))
            cash -= position_size

        # 3. Calculate daily equity (cash + position values at entry cost)
        # Note: We don't have intraday prices, so use entry cost
        total_in_positions = sum(p.size for p in positions)
        equity = cash + total_in_positions
        equity_curve.append((current_date.strftime('%Y-%m-%d'), equity))
        concurrent_counts.append(len(positions))

    # Calculate metrics
    equities = [e[1] for e in equity_curve]
    returns = np.diff(equities) / equities[:-1]

    # Max drawdown
    peak = initial_capital
    max_dd = 0
    for eq in equities:
        peak = max(peak, eq)
        dd = (peak - eq) / peak
        max_dd = max(max_dd, dd)

    return PositionBacktestResult(
        initial_capital=initial_capital,
        final_capital=equities[-1],
        total_return=(equities[-1] - initial_capital) / initial_capital,
        max_concurrent_positions=max(concurrent_counts),
        avg_concurrent_positions=np.mean(concurrent_counts),
        capital_utilization=np.mean(concurrent_counts) * position_size_pct,
        sharpe=np.mean(returns) / np.std(returns) * np.sqrt(252) if np.std(returns) > 0 else 0,
        max_drawdown=max_dd,
        equity_curve=equity_curve,
    )
```

### Notes

- `simple_backtest`: Quick validation during development
- `position_backtest`: Realistic simulation with concurrent position tracking
- Neither accounts for transaction costs or slippage (add in E7 notebooks)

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
    holdout_months: int = 3,  # CRITICAL: True holdout for unbiased evaluation
    output_dir: str = 'models/',
) -> dict:
    """
    Full training pipeline:
    1. Load data and analyze class distribution
    2. Reserve holdout set (final N months - NEVER touched during training)
    3. Prepare features with sample weights
    4. Walk-forward validation on remaining data
    5. Evaluate all models (including baselines)
    6. Select best based on walk-forward results
    7. Retrain on all non-holdout data
    8. Final evaluation on holdout (ONCE, at the very end)
    9. Compare to baselines and warn if no improvement
    10. Save

    CRITICAL: The holdout set is ONLY used once, after model selection,
    to get an unbiased estimate of real-world performance.
    """

    print("Loading training data...")
    df = load_training_data(db_path, target_window=target_window)
    print(f"Loaded {len(df)} samples")

    # Analyze class distribution FIRST
    print("\n" + "="*50)
    class_stats = analyze_class_distribution(df, f'hit_{target_window}d')
    print("="*50)

    # CRITICAL: Reserve holdout set - final N months
    df['_date'] = pd.to_datetime(df['mention_date'])
    max_date = df['_date'].max()
    holdout_start = max_date - pd.DateOffset(months=holdout_months)

    holdout_df = df[df['_date'] >= holdout_start].copy()
    train_val_df = df[df['_date'] < holdout_start].copy()

    print(f"\nTrain/Val samples: {len(train_val_df)}")
    print(f"Holdout samples: {len(holdout_df)} (reserved for final evaluation)")
    print(f"Holdout period: {holdout_start.strftime('%Y-%m-%d')} to {max_date.strftime('%Y-%m-%d')}")

    # Use train_val_df for model selection
    df = train_val_df

    # Prepare features WITH SAMPLE WEIGHTS
    print("\nPreparing features...")
    feature_cols = get_feature_columns(target_window)
    X, y, excess_returns, sample_weights = prepare_features(df, target_window)

    # Scale features
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    # Walk-forward splits
    print("Creating walk-forward splits...")
    splits = walk_forward_split(df, train_months=train_months, test_months=test_months,
                                target_window_days=target_window)
    print(f"Created {len(splits)} splits")

    # Validate no look-ahead bias
    validate_no_leakage(df, splits, target_window)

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
            weights_train = sample_weights[split.train_idx]
            excess_test = excess_returns[split.test_idx]

            # Train WITH SAMPLE WEIGHTS (return-weighted)
            model.fit(X_train, y_train, sample_weight=weights_train)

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

    # Retrain on all non-holdout data
    print("Retraining on all train/val data...")
    best_model = get_models()[best_model_name]
    best_model.fit(X_scaled, y, sample_weight=sample_weights)

    # CRITICAL: Final holdout evaluation (ONLY ONCE)
    print("\n" + "="*50)
    print("HOLDOUT EVALUATION (unbiased final estimate)")
    print("="*50)

    X_holdout, y_holdout, excess_holdout, _ = prepare_features(holdout_df, target_window)
    X_holdout_scaled = scaler.transform(X_holdout)

    holdout_metrics = evaluate_model(best_model, X_holdout_scaled, y_holdout, excess_holdout)

    print(f"Holdout Sharpe: {holdout_metrics['financial']['sharpe_ratio']:.3f}")
    print(f"Holdout Win Rate: {holdout_metrics['financial']['win_rate']:.3f}")
    print(f"Holdout Total Signals: {holdout_metrics['financial']['total_signals']}")

    # BASELINE COMPARISON
    print("\n" + "="*50)
    print("BASELINE COMPARISON (null hypothesis test)")
    print("="*50)

    baselines = get_baseline_models(feature_cols)
    baseline_results = {}

    for name, baseline in baselines.items():
        baseline.fit(X_holdout_scaled, y_holdout)
        metrics = evaluate_model(baseline, X_holdout_scaled, y_holdout, excess_holdout)
        baseline_results[name] = metrics

        print(f"\n{name}:")
        print(f"  Win Rate: {metrics['financial']['win_rate']:.1%}")
        print(f"  Sharpe: {metrics['financial']['sharpe_ratio']:.3f}")

    # Compare best model to baselines
    best_sharpe = holdout_metrics['financial']['sharpe_ratio']
    best_baseline_sharpe = max(
        r['financial']['sharpe_ratio'] for r in baseline_results.values()
    )

    improvement = best_sharpe - best_baseline_sharpe

    print(f"\n{'='*50}")
    print(f"Best model Sharpe: {best_sharpe:.3f}")
    print(f"Best baseline Sharpe: {best_baseline_sharpe:.3f}")
    print(f"Improvement: {improvement:+.3f}")

    if improvement <= 0:
        print("\n⚠️  WARNING: Model does not beat baselines!")
        print("    Consider: more features, different model, or accept null hypothesis.")
    elif improvement < 0.1:
        print("\n⚠️  CAUTION: Model only marginally beats baselines.")
        print("    Alpha may not survive transaction costs.")
    else:
        print("\n✓ Model shows meaningful improvement over baselines.")

    # Warn if holdout performance significantly worse than walk-forward
    wf_sharpe = results[best_model_name]['financial']['sharpe']
    if best_sharpe < wf_sharpe * 0.5:
        print("\n⚠️  WARNING: Holdout Sharpe significantly lower than walk-forward.")
        print("    This may indicate overfitting to the walk-forward validation period.")

    # Save
    print("\nSaving model...")
    version = save_model(
        best_model,
        best_model_name,
        {
            'walk_forward': results[best_model_name],
            'holdout': holdout_metrics,
            'baseline_comparison': baseline_results,
            'improvement_over_baseline': improvement,
        },
        feature_cols,
        scaler=scaler,
        output_dir=output_dir,
    )

    print(f"Saved as version {version}")

    return {
        'best_model': best_model_name,
        'version': version,
        'walk_forward_results': results,
        'holdout_results': holdout_metrics,
        'baseline_results': baseline_results,
        'improvement_over_baseline': improvement,
    }


def validate_no_leakage(
    df: pd.DataFrame,
    splits: list,
    target_window_days: int
) -> None:
    """Verify walk-forward splits have no look-ahead bias."""

    for split in splits:
        train_data = df.iloc[split.train_idx]
        test_data = df.iloc[split.test_idx]

        # 1. No temporal overlap
        train_max = pd.to_datetime(train_data['mention_date']).max()
        test_min = pd.to_datetime(test_data['mention_date']).min()

        assert train_max < test_min, \
            f"Train/test dates overlap in split {split.train_start}"

        # 2. All training outcomes were mature by test start
        train_maturity = pd.to_datetime(train_data['mention_date']) + \
                         pd.Timedelta(days=target_window_days)
        test_start = pd.to_datetime(split.test_start)

        assert (train_maturity <= test_start).all(), \
            f"Training includes immature outcomes in split {split.train_start}"

    print(f"✓ All {len(splits)} splits validated: no look-ahead bias")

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
- **Walk-forward validation** with outcome maturity buffer (no future leakage)
- **Leakage validation** via `validate_no_leakage()` before training
- **Baseline models** for null hypothesis testing (random, momentum, population)
- **Return-weighted training** via sample_weight to prioritize magnitude
- **Class imbalance analysis** before training via `analyze_class_distribution()`
- **XGBoost + sklearn suite** (proven combination)
- **Financial metrics prioritized** (Sharpe, win rate, excess return)
- **Simple backtest** in pipeline, sophisticated in notebooks
- **Model versioning** with metadata and baseline comparison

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

---

## Known Limitations

### 1. Sentiment Extraction Errors Get Amplified

**Issue:** The signal direction logic assumes sentiment extraction is accurate:
- `bullish` prediction + high confidence → `long` signal
- `bearish` prediction + high confidence → `short` signal

If a video is misclassified (e.g., sarcastic bearish content tagged as bullish), the model learns
this error as ground truth. When it later sees similar features, it confidently generates the
*wrong* direction signal.

**Impact:** Model accuracy is bounded by extraction accuracy. A 90% accurate extractor means
~10% of training labels are wrong, limiting achievable performance.

**Mitigation (not in MVP):**
- Confidence-weighted training: weight samples by extraction confidence
- Ensemble extraction: multiple LLM calls with majority vote
- Active learning: flag low-confidence extractions for human review
- Sentiment validation: compare extracted sentiment against price reaction (post-hoc)

**Acceptance for MVP:** This limitation is accepted. The system will still generate alpha if
extraction accuracy is high enough (estimated >85%). Monitor extraction quality in E7 notebooks.

### 2. Position Overlap Not Reflected in Training

**Issue:** Walk-forward validation treats each prediction independently, but real trading has
capital constraints. The backtest (E6.5) handles this, but model training does not.

**Impact:** Model may select more signals than can be simultaneously held.

**Mitigation:** Use `position_backtest()` for realistic performance estimates. Consider
portfolio-aware loss functions in future iterations.

### 3. No Transaction Costs or Slippage

**Issue:** Backtests assume frictionless execution at exact prices.

**Impact:** Real-world returns will be lower.

**Mitigation:** E7 notebooks can add configurable slippage (e.g., 0.1% per trade) for
sensitivity analysis.

---

## E6.10: Test Suite

### Baseline Model Tests

```python
# tests/ml/test_baselines.py

import pytest
import numpy as np
import pandas as pd
from alpha.ml.baselines import (
    RandomBaseline,
    AlwaysBullishBaseline,
    MarketMomentumBaseline,
    PopulationAverageBaseline
)

class TestBaselineModels:
    """Verify baseline models work correctly."""

    @pytest.fixture
    def test_data(self):
        """Generate realistic test dataset."""
        np.random.seed(42)
        n = 1000

        return pd.DataFrame({
            'channel_accuracy_30d': np.random.beta(5, 5, n),
            'mention_velocity_7d': np.random.exponential(2, n),
            'spy_return_7d': np.random.normal(0, 0.05, n),
            'mention_sentiment_encoded': np.random.binomial(1, 0.6, n),
            'hit': np.random.binomial(1, 0.55, n)
        })

    def test_random_baseline_is_approximately_50_percent(self, test_data):
        """Random baseline should achieve ~50% accuracy."""
        baseline = RandomBaseline(seed=42)
        baseline.fit(test_data.drop('hit', axis=1), test_data['hit'])

        predictions = baseline.predict(test_data.drop('hit', axis=1))
        accuracy = (predictions == test_data['hit']).mean()

        # Should be within 5% of 50%
        assert 0.45 <= accuracy <= 0.55

    def test_always_bullish_matches_base_rate(self, test_data):
        """Always bullish accuracy equals positive class rate."""
        baseline = AlwaysBullishBaseline()
        baseline.fit(test_data.drop('hit', axis=1), test_data['hit'])

        predictions = baseline.predict(test_data.drop('hit', axis=1))

        assert (predictions == 1).all()
        expected_accuracy = test_data['hit'].mean()
        actual_accuracy = (predictions == test_data['hit']).mean()
        assert np.isclose(actual_accuracy, expected_accuracy)

    def test_market_momentum_predicts_directionally(self, test_data):
        """Market momentum should predict based on SPY return."""
        feature_cols = list(test_data.drop('hit', axis=1).columns)
        spy_idx = feature_cols.index('spy_return_7d')
        sentiment_idx = feature_cols.index('mention_sentiment_encoded')

        baseline = MarketMomentumBaseline(spy_idx, sentiment_idx, threshold=0.0)
        X = test_data.drop('hit', axis=1).values

        predictions = baseline.predict(X)

        # Verify logic: bullish + positive SPY = predict hit
        for i in range(len(predictions)):
            spy_positive = X[i, spy_idx] > 0
            is_bullish = X[i, sentiment_idx] == 1
            expected = int((is_bullish and spy_positive) or (not is_bullish and not spy_positive))
            assert predictions[i] == expected

    def test_population_average_uses_training_rate(self, test_data):
        """Population average should predict at training set hit rate."""
        train = test_data.iloc[:500]
        test = test_data.iloc[500:]

        baseline = PopulationAverageBaseline()
        baseline.fit(train.drop('hit', axis=1), train['hit'])

        proba = baseline.predict_proba(test.drop('hit', axis=1))

        # All probabilities should equal training hit rate
        expected_rate = train['hit'].mean()
        assert np.allclose(proba[:, 1], expected_rate)


class TestModelBeatsBaselines:
    """Ensure trained model outperforms all baselines."""

    @pytest.fixture
    def trained_model_and_data(self, db_path):
        """Train model and prepare evaluation data."""
        train_data = load_training_data(db_path, max_date='2024-03-31')
        test_data = load_training_data(db_path, min_date='2024-04-01', max_date='2024-06-30')

        X_train, y_train, _, weights = prepare_features(train_data, target_window=30)
        X_test, y_test, excess_returns, _ = prepare_features(test_data, target_window=30)

        from sklearn.preprocessing import StandardScaler
        from xgboost import XGBClassifier

        scaler = StandardScaler()
        X_train_scaled = scaler.fit_transform(X_train)
        X_test_scaled = scaler.transform(X_test)

        model = XGBClassifier(n_estimators=100, max_depth=5, random_state=42)
        model.fit(X_train_scaled, y_train, sample_weight=weights)

        return model, X_test_scaled, y_test, excess_returns, train_data

    def test_model_beats_random(self, trained_model_and_data):
        """Model must beat random guessing."""
        model, X_test, y_test, _, _ = trained_model_and_data

        model_accuracy = (model.predict(X_test) == y_test).mean()

        assert model_accuracy > 0.52, \
            f"Model accuracy {model_accuracy:.3f} doesn't beat random (0.50)"

    def test_model_beats_always_bullish(self, trained_model_and_data):
        """Model must beat always-predict-bullish strategy."""
        model, X_test, y_test, _, _ = trained_model_and_data

        model_accuracy = (model.predict(X_test) == y_test).mean()
        bullish_accuracy = y_test.mean()

        assert model_accuracy > bullish_accuracy, \
            f"Model ({model_accuracy:.3f}) doesn't beat always-bullish ({bullish_accuracy:.3f})"

    def test_model_improvement_is_significant(self, trained_model_and_data):
        """Improvement over baselines should be statistically significant."""
        model, X_test, y_test, _, train_data = trained_model_and_data

        model_preds = model.predict(X_test)

        random_baseline = RandomBaseline(seed=42)
        X_train, y_train, _, _ = prepare_features(train_data, target_window=30)
        random_baseline.fit(X_train, y_train)
        random_preds = random_baseline.predict(X_test)

        # McNemar's test for paired predictions
        from statsmodels.stats.contingency_tables import mcnemar

        model_correct = model_preds == y_test
        random_correct = random_preds == y_test

        table = pd.crosstab(model_correct, random_correct)
        result = mcnemar(table, exact=False)

        assert result.pvalue < 0.05, \
            f"Model improvement not significant (p={result.pvalue:.3f})"
```

### Walk-Forward Validation Tests

```python
# tests/ml/test_walk_forward.py

import pytest
import pandas as pd
import numpy as np
from alpha.ml.validation import walk_forward_split, validate_no_leakage

class TestWalkForwardSplit:
    """Test walk-forward validation splitting."""

    @pytest.fixture
    def sample_data(self):
        """Create sample data spanning 12 months."""
        dates = pd.date_range('2024-01-01', '2024-12-31', freq='D')
        return pd.DataFrame({
            'mention_date': dates,
            'hit_30d': np.random.binomial(1, 0.5, len(dates))
        })

    def test_splits_are_chronological(self, sample_data):
        """Train period should always precede test period."""
        splits = walk_forward_split(
            sample_data,
            train_months=6,
            test_months=1,
            target_window_days=30
        )

        for split in splits:
            assert split.train_end < split.test_start

    def test_no_overlap_between_splits(self, sample_data):
        """Train and test indices should not overlap."""
        splits = walk_forward_split(
            sample_data,
            train_months=6,
            test_months=1,
            target_window_days=30
        )

        for split in splits:
            train_set = set(split.train_idx)
            test_set = set(split.test_idx)
            assert len(train_set & test_set) == 0

    def test_outcome_maturity_buffer(self, sample_data):
        """Training should end target_window_days before test start."""
        target_window = 30
        splits = walk_forward_split(
            sample_data,
            train_months=6,
            test_months=1,
            target_window_days=target_window
        )

        for split in splits:
            train_end = pd.to_datetime(split.train_end)
            test_start = pd.to_datetime(split.test_start)
            gap_days = (test_start - train_end).days

            # Gap should be at least target_window_days
            assert gap_days >= target_window


class TestLeakageValidation:
    """Test look-ahead bias detection."""

    def test_validate_no_leakage_passes_clean_splits(self):
        """Should pass when splits have no leakage."""
        df = pd.DataFrame({
            'mention_date': pd.date_range('2024-01-01', '2024-12-31', freq='D'),
            'hit_30d': np.random.binomial(1, 0.5, 365)
        })

        splits = walk_forward_split(df, train_months=6, test_months=1, target_window_days=30)

        # Should not raise
        validate_no_leakage(df, splits, target_window_days=30)

    def test_validate_no_leakage_fails_on_overlap(self):
        """Should fail when train/test dates overlap."""
        df = pd.DataFrame({
            'mention_date': pd.date_range('2024-01-01', '2024-12-31', freq='D'),
            'hit_30d': np.random.binomial(1, 0.5, 365)
        })

        # Create bad split with overlap
        from dataclasses import dataclass

        @dataclass
        class BadSplit:
            train_start: str = '2024-01-01'
            train_end: str = '2024-06-30'
            test_start: str = '2024-06-15'  # Overlaps!
            test_end: str = '2024-07-31'
            train_idx: np.ndarray = None
            test_idx: np.ndarray = None

        bad_split = BadSplit()
        bad_split.train_idx = df[df['mention_date'] <= '2024-06-30'].index.values
        bad_split.test_idx = df[(df['mention_date'] >= '2024-06-15') &
                                 (df['mention_date'] <= '2024-07-31')].index.values

        with pytest.raises(AssertionError):
            validate_no_leakage(df, [bad_split], target_window_days=30)
```

### Performance Regression Tests

```python
# tests/ml/test_regression.py

import pytest
import json
from pathlib import Path
from alpha.ml.evaluation import calculate_all_metrics

BASELINE_METRICS_PATH = Path(__file__).parent / 'golden' / 'baseline_metrics.json'

class TestPerformanceRegression:
    """Ensure model changes don't degrade performance."""

    @pytest.fixture
    def baseline_metrics(self):
        """Load golden baseline metrics."""
        if not BASELINE_METRICS_PATH.exists():
            pytest.skip("No baseline metrics. Run with --update-baseline first.")

        with open(BASELINE_METRICS_PATH) as f:
            return json.load(f)

    @pytest.fixture
    def current_metrics(self, db_path):
        """Calculate metrics for current model."""
        train_data = load_training_data(db_path, max_date='2024-03-31')
        test_data = load_training_data(db_path, min_date='2024-04-01', max_date='2024-06-30')

        # Train and evaluate
        model = train_model(train_data)
        X_test, y_test, excess_returns, _ = prepare_features(test_data)

        return calculate_all_metrics(
            y_true=y_test,
            y_pred=model.predict(X_test),
            y_proba=model.predict_proba(X_test)[:, 1],
            excess_returns=excess_returns
        )

    def test_accuracy_not_regressed(self, baseline_metrics, current_metrics):
        """Accuracy should not drop more than 2%."""
        baseline = baseline_metrics['accuracy']
        current = current_metrics['accuracy']

        assert current >= baseline - 0.02, \
            f"Accuracy regressed: {current:.3f} < {baseline:.3f} - 0.02"

    def test_sharpe_not_regressed(self, baseline_metrics, current_metrics):
        """Sharpe ratio should not drop more than 0.1."""
        baseline = baseline_metrics['sharpe_ratio']
        current = current_metrics['sharpe_ratio']

        assert current >= baseline - 0.1, \
            f"Sharpe regressed: {current:.2f} < {baseline:.2f} - 0.1"

    def test_profit_factor_not_regressed(self, baseline_metrics, current_metrics):
        """Profit factor should not drop more than 10%."""
        baseline = baseline_metrics['profit_factor']
        current = current_metrics['profit_factor']

        assert current >= baseline * 0.9, \
            f"Profit factor regressed: {current:.2f} < {baseline:.2f} * 0.9"


def update_baseline_metrics(db_path: str):
    """Utility to update golden baseline metrics."""
    train_data = load_training_data(db_path, max_date='2024-03-31')
    test_data = load_training_data(db_path, min_date='2024-04-01', max_date='2024-06-30')

    model = train_model(train_data)
    X_test, y_test, excess_returns, _ = prepare_features(test_data)

    metrics = calculate_all_metrics(
        y_true=y_test,
        y_pred=model.predict(X_test),
        y_proba=model.predict_proba(X_test)[:, 1],
        excess_returns=excess_returns
    )

    BASELINE_METRICS_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(BASELINE_METRICS_PATH, 'w') as f:
        json.dump(metrics, f, indent=2)

    print(f"Updated baseline metrics: {metrics}")
```

### Financial Metrics Tests

```python
# tests/ml/test_financial_metrics.py

import pytest
import numpy as np
from alpha.ml.evaluation import evaluate_financial, FinancialMetrics

class TestFinancialMetrics:
    """Test financial metric calculations."""

    def test_win_rate_calculation(self):
        """Win rate should be proportion of correct predictions."""
        y_true = np.array([1, 1, 0, 1, 0])
        y_pred = np.array([1, 1, 1, 1, 1])  # All predict hit
        excess_returns = np.array([0.05, 0.03, -0.02, 0.01, -0.04])

        metrics = evaluate_financial(y_true, y_pred, excess_returns)

        # 3 hits out of 5 predictions
        assert metrics.win_rate == 0.6

    def test_sharpe_calculation(self):
        """Sharpe should be mean/std of signal returns."""
        y_true = np.array([1, 1, 1, 1])
        y_pred = np.array([1, 1, 1, 1])
        excess_returns = np.array([0.02, 0.03, 0.01, 0.04])

        metrics = evaluate_financial(y_true, y_pred, excess_returns)

        expected_sharpe = np.mean(excess_returns) / np.std(excess_returns)
        assert np.isclose(metrics.sharpe_ratio, expected_sharpe)

    def test_profit_factor_calculation(self):
        """Profit factor should be gross gains / gross losses."""
        y_true = np.array([1, 1, 0, 0])
        y_pred = np.array([1, 1, 1, 1])
        excess_returns = np.array([0.05, 0.03, -0.02, -0.01])

        metrics = evaluate_financial(y_true, y_pred, excess_returns)

        expected_pf = (0.05 + 0.03) / (0.02 + 0.01)
        assert np.isclose(metrics.profit_factor, expected_pf)

    def test_handles_no_signals(self):
        """Should handle case with no positive predictions."""
        y_true = np.array([1, 0, 1])
        y_pred = np.array([0, 0, 0])  # No signals
        excess_returns = np.array([0.05, -0.02, 0.03])

        metrics = evaluate_financial(y_true, y_pred, excess_returns)

        assert metrics.total_signals == 0
        assert metrics.win_rate == 0
        assert metrics.sharpe_ratio == 0

    def test_max_drawdown_calculation(self):
        """Max drawdown should capture worst peak-to-trough."""
        y_true = np.array([1, 1, 0, 0, 1])
        y_pred = np.array([1, 1, 1, 1, 1])
        # Cumulative: 0.1, 0.15, 0.05, -0.05, 0.0
        excess_returns = np.array([0.10, 0.05, -0.10, -0.10, 0.05])

        metrics = evaluate_financial(y_true, y_pred, excess_returns)

        # Peak at 0.15, trough at -0.05, drawdown = 0.20
        assert metrics.max_drawdown == 0.20
```

### Training Pipeline Integration Tests

```python
# tests/integration/test_training_pipeline.py

import pytest
from alpha.ml.pipeline import run_training_pipeline

class TestTrainingPipeline:
    """End-to-end training pipeline tests."""

    def test_pipeline_produces_model(self, db_path, tmp_path):
        """Pipeline should produce saved model."""
        result = run_training_pipeline(
            db_path=db_path,
            target_window=30,
            train_months=3,
            test_months=1,
            holdout_months=1,
            output_dir=str(tmp_path / 'models')
        )

        assert result['version'] is not None
        assert (tmp_path / 'models').exists()

        # Model file should exist
        model_files = list((tmp_path / 'models').glob('*.joblib'))
        assert len(model_files) >= 1

    def test_pipeline_compares_to_baselines(self, db_path, tmp_path):
        """Pipeline should report baseline comparison."""
        result = run_training_pipeline(
            db_path=db_path,
            output_dir=str(tmp_path / 'models')
        )

        assert 'baseline_results' in result
        assert 'improvement_over_baseline' in result
        assert 'random' in result['baseline_results']
        assert 'always_bullish' in result['baseline_results']

    def test_pipeline_warns_on_no_improvement(self, db_path, tmp_path, capsys):
        """Pipeline should warn if model doesn't beat baselines."""
        # This test assumes the model actually struggles
        # In practice, you'd mock the model to underperform
        result = run_training_pipeline(
            db_path=db_path,
            output_dir=str(tmp_path / 'models')
        )

        captured = capsys.readouterr()

        if result['improvement_over_baseline'] <= 0:
            assert 'WARNING' in captured.out
            assert 'does not beat baselines' in captured.out
```
