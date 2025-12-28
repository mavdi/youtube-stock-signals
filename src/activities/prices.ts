import { fetchPriceRangeOHLCV } from './tiingo.js';
import type { DbActivities } from './db.js';
import { getDatabase } from '../lib/db.js';

export interface BackfillResult {
  ticker: string;
  fetched: number;
  startDate: string;
  endDate: string;
}

export interface PriceRow {
  ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjOpen: number;
  adjHigh: number;
  adjLow: number;
  adjClose: number;
  adjVolume: number;
}

export interface PriceActivities {
  backfillPricesForTicker(
    ticker: string,
    startDate: string,
    endDate: string
  ): Promise<BackfillResult>;
}

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

/**
 * Core backfill function that requires db parameter.
 * Used for testing and direct calls.
 */
export async function backfillPricesForTicker(
  ticker: string,
  startDate: string,
  endDate: string,
  db: DbActivities
): Promise<BackfillResult> {
  // Check existing data
  const latestInDb = await db.getLatestPriceDate(ticker);

  // Adjust start date if we have partial data
  const effectiveStart = latestInDb ? addDays(latestInDb, 1) : startDate;

  if (effectiveStart > endDate) {
    // Already up to date
    return { ticker, fetched: 0, startDate: effectiveStart, endDate };
  }

  // Fetch from Tiingo
  const prices = await fetchPriceRangeOHLCV(ticker, effectiveStart, endDate);

  // Save to DB
  if (prices.length > 0) {
    await db.savePrices(prices);
  }

  return {
    ticker,
    fetched: prices.length,
    startDate: effectiveStart,
    endDate,
  };
}

/**
 * Creates price activities with db instance bound.
 * Used by the Temporal worker.
 */
export function createPriceActivities(db: DbActivities): PriceActivities {
  return {
    async backfillPricesForTicker(
      ticker: string,
      startDate: string,
      endDate: string
    ): Promise<BackfillResult> {
      return backfillPricesForTicker(ticker, startDate, endDate, db);
    },
  };
}

/**
 * Get all prices for a ticker within a date range (inclusive).
 * Returns prices ordered by date ascending.
 */
export async function getPriceRange(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<PriceRow[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT
      ticker, date, open, high, low, close, volume,
      adj_open as adjOpen, adj_high as adjHigh,
      adj_low as adjLow, adj_close as adjClose,
      adj_volume as adjVolume
    FROM prices
    WHERE ticker = ?
      AND date >= ?
      AND date <= ?
    ORDER BY date ASC
  `).all(ticker.toUpperCase(), startDate, endDate) as PriceRow[];

  return rows;
}

export interface PriceAtResult {
  price: number;
  actualDate: string;
}

/**
 * Get adjusted close price at or near a given date.
 * Falls back to closest trading day within 5 days if exact date not found.
 */
export async function getPriceAt(
  ticker: string,
  date: string
): Promise<PriceAtResult | null> {
  const db = getDatabase();

  // Try exact date first
  let row = db.prepare(`
    SELECT date, adj_close as adjClose
    FROM prices
    WHERE ticker = ? AND date = ?
  `).get(ticker.toUpperCase(), date) as { date: string; adjClose: number } | undefined;

  if (!row) {
    // Fall back to closest trading day (up to 5 days back)
    row = db.prepare(`
      SELECT date, adj_close as adjClose
      FROM prices
      WHERE ticker = ? AND date <= ? AND date >= date(?, '-5 days')
      ORDER BY date DESC
      LIMIT 1
    `).get(ticker.toUpperCase(), date, date) as { date: string; adjClose: number } | undefined;
  }

  if (!row) return null;

  return {
    price: row.adjClose,
    actualDate: row.date,
  };
}
