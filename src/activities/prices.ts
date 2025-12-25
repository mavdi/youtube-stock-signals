import { fetchPriceRangeOHLCV } from './tiingo.js';
import type { DbActivities } from './db.js';

export interface BackfillResult {
  ticker: string;
  fetched: number;
  startDate: string;
  endDate: string;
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
