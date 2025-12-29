import Database from 'better-sqlite3';
import { getDatabase } from '../lib/db.js';
import { applyAlias } from '../config/ticker-aliases.js';

export interface ValidTickerInfo {
  ticker: string;
  name: string | null;
  exchange: string | null;
  assetType: string | null;
  startDate: string | null;
  endDate: string | null;
}

export interface ValidTickerInput {
  ticker: string;
  name: string | null;
  exchange: string | null;
  assetType: string | null;
  startDate: string | null;
  endDate: string | null;
}

/**
 * Upsert valid tickers into the database.
 */
export async function upsertValidTickers(tickers: ValidTickerInput[]): Promise<void> {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO valid_tickers (ticker, name, exchange, asset_type, start_date, end_date, fetched_at)
    VALUES (@ticker, @name, @exchange, @assetType, @startDate, @endDate, @fetchedAt)
    ON CONFLICT(ticker) DO UPDATE SET
      name = excluded.name,
      exchange = excluded.exchange,
      asset_type = excluded.asset_type,
      start_date = excluded.start_date,
      end_date = excluded.end_date,
      fetched_at = excluded.fetched_at
  `);

  const insertMany = db.transaction((items: ValidTickerInput[]) => {
    for (const item of items) {
      stmt.run({
        ticker: item.ticker.toUpperCase(),
        name: item.name,
        exchange: item.exchange,
        assetType: item.assetType,
        startDate: item.startDate,
        endDate: item.endDate,
        fetchedAt: now,
      });
    }
  });

  insertMany(tickers);
}

/**
 * Lookup a ticker in the valid_tickers table.
 *
 * @param ticker - The ticker to look up (case-insensitive)
 * @returns Ticker info if found, null otherwise
 */
export async function lookupValidTicker(ticker: string): Promise<ValidTickerInfo | null> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  const result = db.prepare(`
    SELECT ticker, name, exchange, asset_type as assetType, start_date as startDate, end_date as endDate
    FROM valid_tickers
    WHERE ticker = ?
  `).get(upper) as ValidTickerInfo | undefined;

  return result ?? null;
}

export interface UnknownTickerInfo {
  ticker: string;
  firstSeenAt: string;
  occurrences: number;
  resolved: number;
  resolvedTo: string | null;
}

export interface GetUnknownTickersOptions {
  pendingOnly?: boolean;
  orderBy?: 'occurrences' | 'first_seen_at';
  limit?: number;
}

export type ResolutionType = 'alias' | 'ignore';

/**
 * Resolve an unknown ticker.
 *
 * @param ticker - The unknown ticker to resolve
 * @param resolution - 'alias' (map to valid ticker) or 'ignore' (mark as invalid)
 * @param resolvedTo - The valid ticker to map to (required if resolution='alias')
 */
export async function resolveUnknownTicker(
  ticker: string,
  resolution: ResolutionType,
  resolvedTo?: string
): Promise<void> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  const resolvedCode = resolution === 'alias' ? 1 : 2;

  db.prepare(`
    UPDATE unknown_tickers
    SET resolved = ?, resolved_to = ?
    WHERE ticker = ?
  `).run(resolvedCode, resolvedTo?.toUpperCase() ?? null, upper);
}

/**
 * Log an unknown ticker for later review.
 * Increments occurrence count if already exists.
 */
export async function logUnknownTicker(ticker: string): Promise<void> {
  const db = getDatabase();
  const upper = ticker.toUpperCase();

  // Check if already resolved
  const existing = db.prepare('SELECT resolved FROM unknown_tickers WHERE ticker = ?').get(upper) as { resolved: number } | undefined;

  if (existing && existing.resolved > 0) {
    // Already resolved, don't re-log
    return;
  }

  db.prepare(`
    INSERT INTO unknown_tickers (ticker, first_seen_at, occurrences)
    VALUES (?, datetime('now'), 1)
    ON CONFLICT(ticker) DO UPDATE SET occurrences = occurrences + 1
  `).run(upper);
}

/**
 * Get unknown tickers for review.
 */
export async function getUnknownTickers(
  options: GetUnknownTickersOptions = {}
): Promise<UnknownTickerInfo[]> {
  const db = getDatabase();
  const { pendingOnly = false, orderBy = 'occurrences', limit = 100 } = options;

  let query = `
    SELECT
      ticker,
      first_seen_at as firstSeenAt,
      occurrences,
      resolved,
      resolved_to as resolvedTo
    FROM unknown_tickers
  `;

  if (pendingOnly) {
    query += ' WHERE resolved = 0';
  }

  query += ` ORDER BY ${orderBy === 'occurrences' ? 'occurrences DESC' : 'first_seen_at DESC'}`;
  query += ` LIMIT ?`;

  return db.prepare(query).all(limit) as UnknownTickerInfo[];
}

export interface NormalizeResult {
  original: string;
  normalized: string;
  valid: boolean;
  isEquity: boolean;
  exchange?: string;
}

/**
 * Normalize a ticker symbol.
 *
 * 1. Applies alias mapping (e.g., FB → META)
 * 2. Looks up in valid_tickers cache
 * 3. Logs unknown tickers for review
 *
 * @param ticker - The ticker to normalize (case-insensitive)
 * @returns Normalization result with validity info
 */
export async function normalizeTicker(ticker: string): Promise<NormalizeResult> {
  const original = ticker;
  const upper = ticker.toUpperCase();

  // Step 1: Apply alias map
  const afterAlias = applyAlias(upper);

  // Step 2: Lookup in valid_tickers
  const tickerInfo = await lookupValidTicker(afterAlias);

  if (!tickerInfo) {
    // Unknown ticker - log for review
    await logUnknownTicker(afterAlias);
    return {
      original,
      normalized: afterAlias,
      valid: false,
      isEquity: false,
    };
  }

  const isEquity = tickerInfo.assetType === 'Stock';

  return {
    original,
    normalized: afterAlias,
    valid: true,
    isEquity,
    exchange: tickerInfo.exchange ?? undefined,
  };
}

export interface DelistingInfo {
  ticker: string;
  endDate: string;
}

/**
 * Detect delisted tickers from the valid_tickers table.
 * Only returns tickers that have mentions in the mentions table.
 *
 * @param db - The database instance
 * @param today - The date to check against (YYYY-MM-DD format)
 * @returns List of delisted ticker info (ticker, end_date)
 */
export async function detectDelistedTickers(
  db: Database.Database,
  today: string
): Promise<DelistingInfo[]> {
  const stmt = db.prepare(`
    SELECT DISTINCT
      m.ticker,
      v.end_date as endDate
    FROM mentions m
    INNER JOIN valid_tickers v ON UPPER(m.ticker) = UPPER(v.ticker)
    WHERE v.end_date IS NOT NULL
      AND v.end_date < ?
  `);

  const rows = stmt.all(today) as DelistingInfo[];
  return rows;
}
