import type { Price } from './schema.js';

// Minimal interface for price lookup operations
export interface PriceLookupDb {
  getPrice(ticker: string, date: string): Promise<Price | null>;
  getClosestPrice(ticker: string, date: string, lookbackDays?: number): Promise<Price | null>;
}

export interface PriceAtResult {
  price: number;
  actualDate: string;
}

export interface WindowPrices {
  [offset: number]: PriceAtResult | null;
}

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export async function getPriceAt(
  ticker: string,
  date: string,
  db: PriceLookupDb
): Promise<PriceAtResult | null> {
  // Try exact date first
  let price = await db.getPrice(ticker, date);

  if (!price) {
    // Fall back to closest trading day (up to 5 days back)
    price = await db.getClosestPrice(ticker, date, 5);
  }

  if (!price) return null;

  return {
    price: price.adjClose,
    actualDate: price.date,
  };
}

export async function getPricesAtWindows(
  ticker: string,
  baseDate: string,
  windows: number[],
  db: PriceLookupDb
): Promise<WindowPrices> {
  const results: WindowPrices = {};

  for (const offset of windows) {
    const targetDate = addDays(baseDate, offset);
    results[offset] = await getPriceAt(ticker, targetDate, db);
  }

  return results;
}

export function getValidatableWindows(
  mentionDate: string,
  windows: readonly number[],
  today?: string
): number[] {
  const todayDate = today ? new Date(today) : new Date();
  const mention = new Date(mentionDate);
  const daysSince = Math.floor(
    (todayDate.getTime() - mention.getTime()) / (1000 * 60 * 60 * 24)
  );

  return windows.filter(w => daysSince >= w);
}

export interface PricesWithBaseline {
  ticker: WindowPrices;
  baseline: WindowPrices;
}

export async function getPricesWithBaseline(
  ticker: string,
  baseDate: string,
  windows: number[],
  db: PriceLookupDb,
  baseline: string = 'SPY'
): Promise<PricesWithBaseline> {
  const [tickerPrices, baselinePrices] = await Promise.all([
    getPricesAtWindows(ticker, baseDate, windows, db),
    getPricesAtWindows(baseline, baseDate, windows, db),
  ]);

  return { ticker: tickerPrices, baseline: baselinePrices };
}
