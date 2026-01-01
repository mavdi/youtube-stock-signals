import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import { createDatabase, closeDatabase } from '../../lib/db.js';
import type Database from 'better-sqlite3';

const TEST_DB_PATH = './data/test.db';

describe('database setup', () => {
  let db: Database.Database;

  beforeEach(() => {
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  afterEach(() => {
    if (db) {
      closeDatabase(db);
    }
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  it('creates database with all tables', () => {
    db = createDatabase(TEST_DB_PATH);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as { name: string }[];

    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toContain('channels');
    expect(tableNames).toContain('videos');
    expect(tableNames).toContain('mentions');
    expect(tableNames).toContain('prices');
    expect(tableNames).toContain('outcomes');
    expect(tableNames).toContain('channel_features');
    expect(tableNames).toContain('ticker_aggregations');
  });

  it('creates videos table with correct columns', () => {
    db = createDatabase(TEST_DB_PATH);

    const columns = db.prepare("PRAGMA table_info('videos')").all() as {
      name: string;
      type: string;
    }[];

    const columnNames = columns.map((c) => c.name);
    expect(columnNames).toContain('id');
    expect(columnNames).toContain('channel_id');
    expect(columnNames).toContain('title');
    expect(columnNames).toContain('published_at');
    expect(columnNames).toContain('transcript');
    expect(columnNames).toContain('processed_at');
  });

  it('creates mentions table with foreign key', () => {
    db = createDatabase(TEST_DB_PATH);

    const fks = db.prepare("PRAGMA foreign_key_list('mentions')").all() as {
      table: string;
    }[];

    expect(fks.some((fk) => fk.table === 'videos')).toBe(true);
  });

  it('cascades delete from channel to videos', () => {
    db = createDatabase(TEST_DB_PATH);

    // Insert test channel
    db.prepare('INSERT INTO channels (id, name, added_at) VALUES (?, ?, ?)').run(
      'test-channel',
      'Test Channel',
      '2024-01-01T00:00:00Z'
    );

    // Insert test video
    db.prepare(
      'INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)'
    ).run('test-video', 'test-channel', 'Test Video', '2024-01-01T00:00:00Z');

    // Verify video exists
    const videoBefore = db
      .prepare('SELECT * FROM videos WHERE id = ?')
      .get('test-video');
    expect(videoBefore).toBeDefined();

    // Delete channel
    db.prepare('DELETE FROM channels WHERE id = ?').run('test-channel');

    // Verify video was also deleted
    const videoAfter = db
      .prepare('SELECT * FROM videos WHERE id = ?')
      .get('test-video');
    expect(videoAfter).toBeUndefined();
  });

  it('cascades delete from video to mentions', () => {
    db = createDatabase(TEST_DB_PATH);

    // Insert test channel and video
    db.prepare('INSERT INTO channels (id, name, added_at) VALUES (?, ?, ?)').run(
      'test-channel',
      'Test Channel',
      '2024-01-01T00:00:00Z'
    );
    db.prepare(
      'INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)'
    ).run('test-video', 'test-channel', 'Test Video', '2024-01-01T00:00:00Z');

    // Insert test mention
    db.prepare(
      'INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at) VALUES (?, ?, ?, ?, ?)'
    ).run('test-video', 'AAPL', 'bullish', 0.9, '2024-01-01T00:00:00Z');

    // Verify mention exists
    const mentionBefore = db
      .prepare('SELECT * FROM mentions WHERE video_id = ?')
      .get('test-video');
    expect(mentionBefore).toBeDefined();

    // Delete video
    db.prepare('DELETE FROM videos WHERE id = ?').run('test-video');

    // Verify mention was also deleted
    const mentionAfter = db
      .prepare('SELECT * FROM mentions WHERE video_id = ?')
      .get('test-video');
    expect(mentionAfter).toBeUndefined();
  });

  it('cascades delete from mention to outcomes', () => {
    db = createDatabase(TEST_DB_PATH);

    // Insert test channel, video, and mention
    db.prepare('INSERT INTO channels (id, name, added_at) VALUES (?, ?, ?)').run(
      'test-channel',
      'Test Channel',
      '2024-01-01T00:00:00Z'
    );
    db.prepare(
      'INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)'
    ).run('test-video', 'test-channel', 'Test Video', '2024-01-01T00:00:00Z');
    const mentionResult = db
      .prepare(
        'INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run('test-video', 'AAPL', 'bullish', 0.9, '2024-01-01T00:00:00Z');
    const mentionId = mentionResult.lastInsertRowid as number;

    // Insert test outcome (V2 schema with multi-window support)
    db.prepare(
      `INSERT INTO outcomes (
        mention_id, window_days, price_at_mention, price_at_window,
        spy_at_mention, spy_at_window, ticker_return, spy_return, excess_return,
        hit, threshold_used, status, mention_date, window_date, scored_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(mentionId, 30, 100.0, 105.0, 500.0, 510.0, 0.05, 0.02, 0.03, 1, 0.026, 'validated', '2024-01-01', '2024-01-31', '2024-01-31T00:00:00Z');

    // Verify outcome exists
    const outcomeBefore = db
      .prepare('SELECT * FROM outcomes WHERE mention_id = ?')
      .get(mentionId);
    expect(outcomeBefore).toBeDefined();

    // Delete mention
    db.prepare('DELETE FROM mentions WHERE id = ?').run(mentionId);

    // Verify outcome was also deleted
    const outcomeAfter = db
      .prepare('SELECT * FROM outcomes WHERE mention_id = ?')
      .get(mentionId);
    expect(outcomeAfter).toBeUndefined();
  });

  it('cascades delete from channel to channel_features', () => {
    db = createDatabase(TEST_DB_PATH);

    // Insert test channel
    db.prepare('INSERT INTO channels (id, name, added_at) VALUES (?, ?, ?)').run(
      'test-channel',
      'Test Channel',
      '2024-01-01T00:00:00Z'
    );

    // Insert channel features
    db.prepare(`
      INSERT INTO channel_features (
        channel_id, date, accuracy_7d, accuracy_30d, videos_7d, videos_30d,
        unique_tickers_7d, unique_tickers_30d
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('test-channel', '2024-01-01', 0.75, 0.80, 5, 20, 10, 25);

    // Verify features exist
    const featuresBefore = db
      .prepare('SELECT * FROM channel_features WHERE channel_id = ?')
      .get('test-channel');
    expect(featuresBefore).toBeDefined();

    // Delete channel
    db.prepare('DELETE FROM channels WHERE id = ?').run('test-channel');

    // Verify features were also deleted
    const featuresAfter = db
      .prepare('SELECT * FROM channel_features WHERE channel_id = ?')
      .get('test-channel');
    expect(featuresAfter).toBeUndefined();
  });

  describe('valid_tickers table', () => {
    it('should create valid_tickers table on initialization', () => {
      db = createDatabase(TEST_DB_PATH);
      const result = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='table' AND name='valid_tickers'
      `).get();
      expect(result).toBeDefined();
      expect((result as { name: string }).name).toBe('valid_tickers');
    });

    it('should have correct columns', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(valid_tickers)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('ticker');
      expect(columnNames).toContain('name');
      expect(columnNames).toContain('exchange');
      expect(columnNames).toContain('asset_type');
      expect(columnNames).toContain('start_date');
      expect(columnNames).toContain('end_date');
      expect(columnNames).toContain('fetched_at');
    });

    it('should create indexes on exchange and asset_type', () => {
      db = createDatabase(TEST_DB_PATH);
      const indexes = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='index' AND tbl_name='valid_tickers'
      `).all();
      const indexNames = indexes.map((i: any) => i.name);
      expect(indexNames).toContain('idx_valid_tickers_exchange');
      expect(indexNames).toContain('idx_valid_tickers_asset_type');
    });

    it('should have correct column types and constraints', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(valid_tickers)`).all();

      const tickerCol = columns.find((c: any) => c.name === 'ticker') as any;
      expect(tickerCol.type).toBe('TEXT');
      expect(tickerCol.pk).toBe(1); // Primary key

      const fetchedAtCol = columns.find((c: any) => c.name === 'fetched_at') as any;
      expect(fetchedAtCol.notnull).toBe(1); // NOT NULL constraint
    });
  });

  describe('unknown_tickers table', () => {
    it('should create unknown_tickers table on initialization', () => {
      db = createDatabase(TEST_DB_PATH);
      const result = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='table' AND name='unknown_tickers'
      `).get();
      expect(result).toBeDefined();
      expect((result as {name: string}).name).toBe('unknown_tickers');
    });

    it('should have correct columns', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(unknown_tickers)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('ticker');
      expect(columnNames).toContain('first_seen_at');
      expect(columnNames).toContain('occurrences');
      expect(columnNames).toContain('resolved');
      expect(columnNames).toContain('resolved_to');
    });

    it('should have index on resolved column', () => {
      db = createDatabase(TEST_DB_PATH);
      const indexes = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='index' AND tbl_name='unknown_tickers'
      `).all();
      const indexNames = indexes.map((i: any) => i.name);
      expect(indexNames).toContain('idx_unknown_tickers_resolved');
    });
  });

  describe('mentions table enhancements', () => {
    it('should have mention_date column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('mention_date');
    });

    it('should have prediction column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('prediction');
    });

    it('should have price_target column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('price_target');
    });

    it('should have timeframe column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(mentions)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('timeframe');
    });

    it('should have index on mention_date', () => {
      db = createDatabase(TEST_DB_PATH);
      const indexes = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='index' AND tbl_name='mentions'
      `).all();
      const indexNames = indexes.map((i: any) => i.name);
      expect(indexNames).toContain('idx_mentions_date');
    });
  });

  describe('prices table (OHLCV)', () => {
    it('has all OHLCV columns', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(prices)`).all() as { name: string }[];
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('ticker');
      expect(columnNames).toContain('date');
      expect(columnNames).toContain('open');
      expect(columnNames).toContain('high');
      expect(columnNames).toContain('low');
      expect(columnNames).toContain('close');
      expect(columnNames).toContain('volume');
      expect(columnNames).toContain('adj_open');
      expect(columnNames).toContain('adj_high');
      expect(columnNames).toContain('adj_low');
      expect(columnNames).toContain('adj_close');
      expect(columnNames).toContain('adj_volume');
      expect(columnNames).toContain('div_cash');
      expect(columnNames).toContain('split_factor');
      expect(columnNames).toContain('fetched_at');
    });
  });

  describe('channels table metadata', () => {
    it('should have subscriber_count column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(channels)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('subscriber_count');
    });

    it('should have video_count column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(channels)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('video_count');
    });

    it('should have description column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(channels)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('description');
    });

    it('should have metadata_updated_at column', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(channels)`).all();
      const columnNames = columns.map((c: any) => c.name);
      expect(columnNames).toContain('metadata_updated_at');
    });
  });

  describe('channel_features schema migration', () => {
    it('should have velocity columns after migration', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare('PRAGMA table_info(channel_features)').all() as { name: string }[];
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('videos_per_day_7d');
      expect(columnNames).toContain('videos_per_day_30d');
      expect(columnNames).toContain('velocity_trend');
      expect(columnNames).toContain('accuracy_trend');
      expect(columnNames).toContain('avg_confidence_30d');
    });
  });

  describe('ticker_aggregations table', () => {
    it('should exist with correct schema', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare('PRAGMA table_info(ticker_aggregations)').all() as { name: string }[];
      const columnNames = columns.map(c => c.name);

      expect(columnNames).toContain('ticker');
      expect(columnNames).toContain('date');
      expect(columnNames).toContain('mention_count_7d');
      expect(columnNames).toContain('mention_count_30d');
      expect(columnNames).toContain('mention_velocity_7d');
      expect(columnNames).toContain('bullish_ratio_7d');
      expect(columnNames).toContain('bullish_ratio_30d');
      expect(columnNames).toContain('avg_confidence_7d');
      expect(columnNames).toContain('avg_confidence_30d');
      expect(columnNames).toContain('weighted_avg_confidence_7d');
      expect(columnNames).toContain('weighted_avg_confidence_30d');
      expect(columnNames).toContain('hit_rate_7d');
      expect(columnNames).toContain('hit_rate_30d');
      expect(columnNames).toContain('unique_channels_7d');
      expect(columnNames).toContain('unique_channels_30d');
    });

    it('should have composite primary key on ticker and date', () => {
      db = createDatabase(TEST_DB_PATH);

      // Insert first row
      db.prepare(`
        INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
        VALUES ('AAPL', '2024-01-01', 5, 10, 2, 4)
      `).run();

      // Same ticker, different date should work
      db.prepare(`
        INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
        VALUES ('AAPL', '2024-01-02', 6, 11, 3, 5)
      `).run();

      // Duplicate should fail
      expect(() => {
        db.prepare(`
          INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
          VALUES ('AAPL', '2024-01-01', 7, 12, 4, 6)
        `).run();
      }).toThrow();
    });

    it('should have indexes on date and ticker', () => {
      db = createDatabase(TEST_DB_PATH);
      const indexes = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='index' AND tbl_name='ticker_aggregations'
      `).all();
      const indexNames = indexes.map((i: any) => i.name);

      expect(indexNames).toContain('idx_ticker_agg_date');
      expect(indexNames).toContain('idx_ticker_agg_ticker');
    });
  });

  describe('prediction_features table', () => {
    it('should have prediction_features table with all columns', () => {
      db = createDatabase(TEST_DB_PATH);
      const columns = db.prepare(`PRAGMA table_info(prediction_features)`).all() as { name: string }[];
      const columnNames = columns.map(c => c.name);

      // Core identifiers
      expect(columnNames).toContain('mention_id');
      expect(columnNames).toContain('ticker');
      expect(columnNames).toContain('channel_id');
      expect(columnNames).toContain('mention_date');

      // Targets (all VALIDATION_WINDOWS)
      expect(columnNames).toContain('hit_7d');
      expect(columnNames).toContain('hit_14d'); // Added for backward compatibility
      expect(columnNames).toContain('hit_30d');
      expect(columnNames).toContain('hit_90d');
      expect(columnNames).toContain('hit_180d');

      // Channel features
      expect(columnNames).toContain('channel_accuracy_7d');
      expect(columnNames).toContain('channel_accuracy_30d');
      expect(columnNames).toContain('channel_accuracy_trend');
      expect(columnNames).toContain('channel_is_new');

      // Ticker features
      expect(columnNames).toContain('ticker_bullish_ratio_30d');
      expect(columnNames).toContain('ticker_is_new');

      // Cross features
      expect(columnNames).toContain('channel_ticker_hit_rate_7d');
      expect(columnNames).toContain('channel_ticker_hit_rate_30d');
      expect(columnNames).toContain('channel_ticker_count');

      // Market context
      expect(columnNames).toContain('spy_return_7d');
      expect(columnNames).toContain('spy_realized_vol_20d');

      // Metadata
      expect(columnNames).toContain('features_built_at');
    });

    it('should have indexes on prediction_features', () => {
      db = createDatabase(TEST_DB_PATH);
      const indexes = db.prepare(`PRAGMA index_list(prediction_features)`).all() as { name: string }[];
      const indexNames = indexes.map(i => i.name);

      expect(indexNames).toContain('idx_pred_features_date');
      expect(indexNames).toContain('idx_pred_features_ticker');
      expect(indexNames).toContain('idx_pred_features_channel');
    });
  });
});
