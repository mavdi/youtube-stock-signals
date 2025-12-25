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

  -- Accuracy outcomes (populated 14 days after video)
  CREATE TABLE IF NOT EXISTS outcomes (
    mention_id INTEGER PRIMARY KEY,
    price_at_video REAL NOT NULL,
    price_at_check REAL NOT NULL,
    pct_change REAL NOT NULL,
    correct INTEGER NOT NULL,
    scored_at TEXT NOT NULL,
    FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
  );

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
