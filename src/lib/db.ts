import Database from 'better-sqlite3';

const SCHEMA = `
  -- Channels we're tracking
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    added_at TEXT NOT NULL
  );

  -- Individual videos
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    title TEXT NOT NULL,
    published_at TEXT NOT NULL,
    transcript TEXT,
    processed_at TEXT,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
  );

  -- Extracted mentions (one video can mention multiple tickers)
  CREATE TABLE IF NOT EXISTS mentions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    sentiment TEXT NOT NULL CHECK (sentiment IN ('bullish', 'bearish')),
    confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    reasoning TEXT,
    extracted_at TEXT NOT NULL,
    mention_date TEXT,
    prediction TEXT,
    price_target REAL,
    timeframe TEXT,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  -- Daily price data for tickers we care about (Full OHLCV)
  CREATE TABLE IF NOT EXISTS prices (
    ticker TEXT NOT NULL,
    date TEXT NOT NULL,
    open REAL NOT NULL,
    high REAL NOT NULL,
    low REAL NOT NULL,
    close REAL NOT NULL,
    volume INTEGER NOT NULL,
    adj_open REAL NOT NULL,
    adj_high REAL NOT NULL,
    adj_low REAL NOT NULL,
    adj_close REAL NOT NULL,
    adj_volume INTEGER NOT NULL,
    div_cash REAL DEFAULT 0,
    split_factor REAL DEFAULT 1,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (ticker, date)
  );

  -- Accuracy outcomes (one row per mention per window)
  CREATE TABLE IF NOT EXISTS outcomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mention_id INTEGER NOT NULL,
    window_days INTEGER NOT NULL,

    -- Prices
    price_at_mention REAL,
    price_at_window REAL,
    spy_at_mention REAL,
    spy_at_window REAL,

    -- Returns (decimals)
    ticker_return REAL,
    spy_return REAL,
    excess_return REAL,

    -- Hit determination
    hit INTEGER NOT NULL,
    threshold_used REAL NOT NULL,

    -- Status
    status TEXT NOT NULL DEFAULT 'validated',

    -- Dates
    mention_date TEXT NOT NULL,
    window_date TEXT NOT NULL,
    scored_at TEXT NOT NULL,

    UNIQUE(mention_id, window_days),
    FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_outcomes_mention ON outcomes(mention_id);
  CREATE INDEX IF NOT EXISTS idx_outcomes_window ON outcomes(window_days);
  CREATE INDEX IF NOT EXISTS idx_outcomes_status ON outcomes(status);
  CREATE INDEX IF NOT EXISTS idx_outcomes_scored ON outcomes(scored_at);

  -- Daily computed features per channel
  CREATE TABLE IF NOT EXISTS channel_features (
    channel_id TEXT NOT NULL,
    date TEXT NOT NULL,
    accuracy_7d REAL,
    accuracy_30d REAL,
    accuracy_90d REAL,
    accuracy_180d REAL,
    videos_7d INTEGER NOT NULL,
    videos_30d INTEGER NOT NULL,
    mentions_per_video_7d REAL,
    mentions_per_video_30d REAL,
    avg_confidence_7d REAL,
    confidence_accuracy_corr_30d REAL,
    accuracy_stddev_30d REAL,
    sentiment_ratio_7d REAL,
    unique_tickers_7d INTEGER NOT NULL,
    unique_tickers_30d INTEGER NOT NULL,
    PRIMARY KEY (channel_id, date),
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
  );

  -- Per-ticker daily aggregations
  CREATE TABLE IF NOT EXISTS ticker_aggregations (
    ticker TEXT NOT NULL,
    date TEXT NOT NULL,

    -- Volume metrics
    mention_count_7d INTEGER NOT NULL DEFAULT 0,
    mention_count_30d INTEGER NOT NULL DEFAULT 0,
    mention_velocity_7d REAL,

    -- Sentiment metrics
    bullish_ratio_7d REAL,
    bullish_ratio_30d REAL,

    -- Confidence (raw average)
    avg_confidence_7d REAL,
    avg_confidence_30d REAL,

    -- Confidence (weighted by channel accuracy)
    weighted_avg_confidence_7d REAL,
    weighted_avg_confidence_30d REAL,

    -- Hit rates
    hit_rate_7d REAL,
    hit_rate_30d REAL,

    -- Diversity metrics
    unique_channels_7d INTEGER NOT NULL DEFAULT 0,
    unique_channels_30d INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (ticker, date)
  );

  -- Prediction features for ML training
  CREATE TABLE IF NOT EXISTS prediction_features (
    mention_id INTEGER PRIMARY KEY,
    ticker TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    mention_date TEXT NOT NULL,

    -- Targets (all VALIDATION_WINDOWS)
    hit_7d INTEGER,
    hit_14d INTEGER,
    hit_30d INTEGER,
    hit_90d INTEGER,
    hit_180d INTEGER,

    -- Channel features
    channel_accuracy_7d REAL,
    channel_accuracy_30d REAL,
    channel_accuracy_90d REAL,
    channel_accuracy_trend REAL,
    channel_velocity_trend REAL,
    channel_avg_confidence_30d REAL,
    channel_videos_30d INTEGER,
    channel_unique_tickers_30d INTEGER,

    -- Ticker features
    ticker_bullish_ratio_30d REAL,
    ticker_mention_velocity_7d REAL,
    ticker_weighted_confidence_30d REAL,
    ticker_hit_rate_30d REAL,
    ticker_unique_channels_30d INTEGER,

    -- Mention features
    mention_confidence REAL NOT NULL,
    mention_sentiment TEXT NOT NULL,

    -- Cross features
    channel_ticker_hit_rate_7d REAL,
    channel_ticker_hit_rate_30d REAL,
    channel_ticker_hit_rate_90d REAL,
    channel_ticker_hit_rate_180d REAL,
    channel_ticker_count INTEGER,

    -- Temporal features
    day_of_week INTEGER,
    is_monday INTEGER,
    is_friday INTEGER,
    day_of_month INTEGER,
    is_month_end INTEGER,
    is_month_start INTEGER,

    -- Market context
    spy_return_7d REAL,
    spy_realized_vol_20d REAL,

    -- Cold-start indicators
    channel_is_new INTEGER DEFAULT 0,
    ticker_is_new INTEGER DEFAULT 0,
    channel_sample_size INTEGER DEFAULT 0,

    -- Metadata
    features_built_at TEXT NOT NULL,

    FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_pred_features_date ON prediction_features(mention_date);
  CREATE INDEX IF NOT EXISTS idx_pred_features_ticker ON prediction_features(ticker);
  CREATE INDEX IF NOT EXISTS idx_pred_features_channel ON prediction_features(channel_id);
  CREATE INDEX IF NOT EXISTS idx_pred_features_hit30d ON prediction_features(hit_30d);

  -- Valid tickers from Tiingo API
  CREATE TABLE IF NOT EXISTS valid_tickers (
    ticker TEXT PRIMARY KEY,
    name TEXT,
    exchange TEXT,
    asset_type TEXT,
    start_date TEXT,
    end_date TEXT,
    fetched_at TEXT NOT NULL
  );

  -- Unknown tickers for review
  CREATE TABLE IF NOT EXISTS unknown_tickers (
    ticker TEXT PRIMARY KEY,
    first_seen_at TEXT NOT NULL,
    occurrences INTEGER DEFAULT 1,
    resolved INTEGER DEFAULT 0,
    resolved_to TEXT
  );

  -- Indexes for common queries
  CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id);
  CREATE INDEX IF NOT EXISTS idx_videos_published ON videos(published_at);
  CREATE INDEX IF NOT EXISTS idx_mentions_video ON mentions(video_id);
  CREATE INDEX IF NOT EXISTS idx_mentions_ticker ON mentions(ticker);
  CREATE INDEX IF NOT EXISTS idx_mentions_date ON mentions(mention_date);
  CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date);
  CREATE INDEX IF NOT EXISTS idx_channel_features_date ON channel_features(date);
  CREATE INDEX IF NOT EXISTS idx_ticker_agg_date ON ticker_aggregations(date);
  CREATE INDEX IF NOT EXISTS idx_ticker_agg_ticker ON ticker_aggregations(ticker);
  CREATE INDEX IF NOT EXISTS idx_valid_tickers_exchange ON valid_tickers(exchange);
  CREATE INDEX IF NOT EXISTS idx_valid_tickers_asset_type ON valid_tickers(asset_type);
  CREATE INDEX IF NOT EXISTS idx_unknown_tickers_resolved ON unknown_tickers(resolved);
`;

export function createDatabase(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');  // Ensure writes are flushed before returning
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);

  // Migration: Add new columns to mentions table if they don't exist
  const mentionColumns = db.prepare(`PRAGMA table_info(mentions)`).all();
  const mentionColumnNames = mentionColumns.map((c: any) => c.name);

  if (!mentionColumnNames.includes('mention_date')) {
    db.exec(`ALTER TABLE mentions ADD COLUMN mention_date TEXT`);
    // Backfill from videos table
    db.exec(`
      UPDATE mentions SET mention_date = (
        SELECT date(published_at) FROM videos WHERE videos.id = mentions.video_id
      )
    `);
  }
  if (!mentionColumnNames.includes('prediction')) {
    db.exec(`ALTER TABLE mentions ADD COLUMN prediction TEXT`);
  }
  if (!mentionColumnNames.includes('price_target')) {
    db.exec(`ALTER TABLE mentions ADD COLUMN price_target REAL`);
  }
  if (!mentionColumnNames.includes('timeframe')) {
    db.exec(`ALTER TABLE mentions ADD COLUMN timeframe TEXT`);
  }

  // Create index if not exists
  db.exec(`CREATE INDEX IF NOT EXISTS idx_mentions_date ON mentions(mention_date);`);

  // Migration: Add new metadata columns to channels table if they don't exist
  const channelColumns = db.prepare(`PRAGMA table_info(channels)`).all();
  const channelColumnNames = channelColumns.map((c: any) => c.name);

  if (!channelColumnNames.includes('subscriber_count')) {
    db.exec(`ALTER TABLE channels ADD COLUMN subscriber_count INTEGER`);
  }
  if (!channelColumnNames.includes('video_count')) {
    db.exec(`ALTER TABLE channels ADD COLUMN video_count INTEGER`);
  }
  if (!channelColumnNames.includes('description')) {
    db.exec(`ALTER TABLE channels ADD COLUMN description TEXT`);
  }
  if (!channelColumnNames.includes('metadata_updated_at')) {
    db.exec(`ALTER TABLE channels ADD COLUMN metadata_updated_at TEXT`);
  }

  // Migration: Upgrade prices table to OHLCV if needed
  const priceColumns = db.prepare(`PRAGMA table_info(prices)`).all();
  const priceColumnNames = priceColumns.map((c: any) => c.name);

  if (!priceColumnNames.includes('adj_close')) {
    // Old schema detected - drop and recreate (experimental data acceptable to lose)
    db.exec(`DROP TABLE IF EXISTS prices`);
    db.exec(`
      CREATE TABLE IF NOT EXISTS prices (
        ticker TEXT NOT NULL,
        date TEXT NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume INTEGER NOT NULL,
        adj_open REAL NOT NULL,
        adj_high REAL NOT NULL,
        adj_low REAL NOT NULL,
        adj_close REAL NOT NULL,
        adj_volume INTEGER NOT NULL,
        div_cash REAL DEFAULT 0,
        split_factor REAL DEFAULT 1,
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (ticker, date)
      )
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_prices_ticker ON prices(ticker)`);
  }

  // Migration: Upgrade outcomes table to V2 schema if needed
  const outcomeColumns = db.prepare(`PRAGMA table_info(outcomes)`).all();
  const outcomeColumnNames = outcomeColumns.map((c: any) => c.name);

  if (!outcomeColumnNames.includes('window_days')) {
    // Old schema detected - drop and recreate
    db.exec(`DROP TABLE IF EXISTS outcomes`);
    db.exec(`
      CREATE TABLE IF NOT EXISTS outcomes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mention_id INTEGER NOT NULL,
        window_days INTEGER NOT NULL,
        price_at_mention REAL,
        price_at_window REAL,
        spy_at_mention REAL,
        spy_at_window REAL,
        ticker_return REAL,
        spy_return REAL,
        excess_return REAL,
        hit INTEGER NOT NULL,
        threshold_used REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'validated',
        mention_date TEXT NOT NULL,
        window_date TEXT NOT NULL,
        scored_at TEXT NOT NULL,
        UNIQUE(mention_id, window_days),
        FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
      )
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_mention ON outcomes(mention_id)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_window ON outcomes(window_days)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_status ON outcomes(status)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_outcomes_scored ON outcomes(scored_at)`);
  }

  // Migration: Add E4 columns to channel_features table
  const cfColumns = db.prepare(`PRAGMA table_info(channel_features)`).all();
  const cfColumnNames = (cfColumns as { name: string }[]).map(c => c.name);

  if (!cfColumnNames.includes('videos_per_day_7d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN videos_per_day_7d REAL`);
  }
  if (!cfColumnNames.includes('videos_per_day_30d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN videos_per_day_30d REAL`);
  }
  if (!cfColumnNames.includes('velocity_trend')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN velocity_trend REAL`);
  }
  if (!cfColumnNames.includes('accuracy_trend')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN accuracy_trend REAL`);
  }
  if (!cfColumnNames.includes('avg_confidence_30d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN avg_confidence_30d REAL`);
  }

  // Migration: Add hit_14d column to prediction_features for backward compatibility
  const pfColumns = db.prepare(`PRAGMA table_info(prediction_features)`).all();
  const pfColumnNames = (pfColumns as { name: string }[]).map(c => c.name);

  if (!pfColumnNames.includes('hit_14d')) {
    db.exec(`ALTER TABLE prediction_features ADD COLUMN hit_14d INTEGER`);
  }

  return db;
}

export function closeDatabase(db: Database.Database): void {
  db.close();
}

// Singleton instance for simplified test usage
let dbInstance: Database.Database | null = null;

/**
 * Initialize the database singleton (primarily for tests).
 * @param path - Path to database file, or ':memory:' for in-memory database
 */
export function initDatabase(path: string): Database.Database {
  if (dbInstance) {
    dbInstance.close();
  }
  dbInstance = createDatabase(path);
  return dbInstance;
}

/**
 * Get the current database singleton instance.
 * Throws if database hasn't been initialized.
 */
export function getDatabase(): Database.Database {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return dbInstance;
}
