"""Database utilities for Alpha notebooks."""

import os
import sqlite3
from pathlib import Path

import pandas as pd


def get_project_root() -> Path:
    """Find project root by looking for known markers."""
    current = Path(__file__).resolve().parent
    markers = [".git", "pyproject.toml", "package.json"]

    while current != current.parent:
        for marker in markers:
            if (current / marker).exists():
                return current
        current = current.parent

    return Path(__file__).resolve().parent.parent


def get_db_path() -> str:
    """Get database path with environment variable override."""
    if env_path := os.environ.get("ALPHA_DB_PATH"):
        return env_path
    return str(get_project_root() / "data" / "alpha.db")


def get_connection() -> sqlite3.Connection:
    """Get database connection."""
    db_path = get_db_path()
    if not Path(db_path).exists():
        raise FileNotFoundError(f"Database not found at {db_path}")
    return sqlite3.connect(db_path)


def query_df(sql: str, params: list | None = None) -> pd.DataFrame:
    """Run SQL query and return DataFrame."""
    with get_connection() as conn:
        return pd.read_sql(sql, conn, params=params or [])


# Common queries
def get_channels() -> pd.DataFrame:
    """Get all channels."""
    return query_df("SELECT * FROM channels ORDER BY name")


def get_videos() -> pd.DataFrame:
    """Get all videos."""
    return query_df("""
        SELECT v.*, c.name as channel_name
        FROM videos v
        JOIN channels c ON v.channel_id = c.id
        ORDER BY v.published_at DESC
    """)


def get_mentions(days: int | None = None) -> pd.DataFrame:
    """Get mentions, optionally filtered by recency."""
    if days:
        return query_df("""
            SELECT m.*, v.channel_id, v.published_at, c.name as channel_name
            FROM mentions m
            JOIN videos v ON m.video_id = v.id
            JOIN channels c ON v.channel_id = c.id
            WHERE m.mention_date > date('now', ?)
            ORDER BY m.mention_date DESC
        """, [f"-{days} days"])
    return query_df("""
        SELECT m.*, v.channel_id, v.published_at, c.name as channel_name
        FROM mentions m
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        ORDER BY m.mention_date DESC
    """)


def get_outcomes(window_days: int = 30) -> pd.DataFrame:
    """Get outcomes for a specific window."""
    return query_df("""
        SELECT o.*, m.ticker, m.sentiment, m.confidence, v.channel_id, c.name as channel_name
        FROM outcomes o
        JOIN mentions m ON o.mention_id = m.id
        JOIN videos v ON m.video_id = v.id
        JOIN channels c ON v.channel_id = c.id
        WHERE o.window_days = ?
        ORDER BY o.mention_date DESC
    """, [window_days])


def get_channel_features(date: str | None = None) -> pd.DataFrame:
    """Get channel features, optionally for a specific date."""
    if date:
        return query_df("""
            SELECT cf.*, c.name as channel_name
            FROM channel_features cf
            JOIN channels c ON cf.channel_id = c.id
            WHERE cf.date = ?
        """, [date])
    return query_df("""
        SELECT cf.*, c.name as channel_name
        FROM channel_features cf
        JOIN channels c ON cf.channel_id = c.id
        ORDER BY cf.date DESC
    """)


def get_prediction_features() -> pd.DataFrame:
    """Get all prediction features for ML."""
    return query_df("""
        SELECT pf.*, c.name as channel_name
        FROM prediction_features pf
        JOIN channels c ON pf.channel_id = c.id
        ORDER BY pf.mention_date DESC
    """)
