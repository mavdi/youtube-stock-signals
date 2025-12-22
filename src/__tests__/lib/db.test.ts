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
});
