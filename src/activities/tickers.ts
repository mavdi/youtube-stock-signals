import { getDatabase } from '../lib/db';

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
