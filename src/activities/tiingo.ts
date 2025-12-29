import type { Price } from '../lib/schema.js';
import { getConfig } from '../config/env.js';

const TIINGO_BASE_URL = 'https://api.tiingo.com';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Check if an HTTP status code should trigger a retry
 * - 429: Rate limit exceeded
 * - 5xx: Server errors
 */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

interface TiingoPriceResponse {
  date: string;
  close: number;
  adjClose?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

interface TiingoOHLCVResponse {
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
  divCash?: number;
  splitFactor?: number;
}

function formatDate(isoDate: string): string {
  // Convert "2024-12-15T00:00:00+00:00" to "2024-12-15"
  return isoDate.split('T')[0];
}

export async function fetchDailyPrices(
  tickers: string[],
  date: string
): Promise<Price[]> {
  const config = getConfig();
  const apiKey = config.tiingoApiKey;

  if (!apiKey) {
    throw new Error('TIINGO_API_KEY not configured');
  }

  const prices: Price[] = [];

  for (const ticker of tickers) {
    try {
      const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${date}&endDate=${date}&token=${apiKey}`;

      const response = await fetch(url);

      if (!response.ok) {
        console.warn(`Tiingo API error for ${ticker}: ${response.status}`);
        continue;
      }

      const data = (await response.json()) as TiingoOHLCVResponse[];

      if (data.length > 0) {
        const d = data[0];
        prices.push({
          ticker: ticker.toUpperCase(),
          date: formatDate(d.date),
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
          volume: d.volume,
          adjOpen: d.adjOpen,
          adjHigh: d.adjHigh,
          adjLow: d.adjLow,
          adjClose: d.adjClose,
          adjVolume: d.adjVolume,
          divCash: d.divCash ?? 0,
          splitFactor: d.splitFactor ?? 1,
          fetchedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      console.error(`Failed to fetch price for ${ticker}:`, error);
      continue;
    }
  }

  return prices;
}

export async function fetchPriceRange(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<Price[]> {
  const config = getConfig();
  const apiKey = config.tiingoApiKey;

  if (!apiKey) {
    throw new Error('TIINGO_API_KEY not configured');
  }

  try {
    const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${startDate}&endDate=${endDate}&token=${apiKey}`;

    const response = await fetch(url);

    if (!response.ok) {
      console.warn(`Tiingo API error for ${ticker}: ${response.status}`);
      return [];
    }

    const data = (await response.json()) as TiingoOHLCVResponse[];

    return data.map((d) => ({
      ticker: ticker.toUpperCase(),
      date: formatDate(d.date),
      open: d.open,
      high: d.high,
      low: d.low,
      close: d.close,
      volume: d.volume,
      adjOpen: d.adjOpen,
      adjHigh: d.adjHigh,
      adjLow: d.adjLow,
      adjClose: d.adjClose,
      adjVolume: d.adjVolume,
      divCash: d.divCash ?? 0,
      splitFactor: d.splitFactor ?? 1,
      fetchedAt: new Date().toISOString(),
    }));
  } catch (error) {
    console.error(`Failed to fetch price range for ${ticker}:`, error);
    return [];
  }
}

export async function fetchPriceRangeOHLCV(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<Price[]> {
  const config = getConfig();
  const apiKey = config.tiingoApiKey;

  if (!apiKey) {
    throw new Error('TIINGO_API_KEY not configured');
  }

  try {
    const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${startDate}&endDate=${endDate}&token=${apiKey}`;

    const response = await fetch(url);

    if (!response.ok) {
      console.warn(`Tiingo API error for ${ticker}: ${response.status}`);
      return [];
    }

    const data = (await response.json()) as TiingoOHLCVResponse[];

    return data.map((d) => ({
      ticker: ticker.toUpperCase(),
      date: d.date.split('T')[0],
      open: d.open,
      high: d.high,
      low: d.low,
      close: d.close,
      volume: d.volume,
      adjOpen: d.adjOpen,
      adjHigh: d.adjHigh,
      adjLow: d.adjLow,
      adjClose: d.adjClose,
      adjVolume: d.adjVolume,
      divCash: d.divCash ?? 0,
      splitFactor: d.splitFactor ?? 1,
      fetchedAt: new Date().toISOString(),
    }));
  } catch (error) {
    console.error(`Failed to fetch OHLCV for ${ticker}:`, error);
    return [];
  }
}

/**
 * Fetch price data with retry logic and exponential backoff.
 *
 * Retries on:
 * - 429 (rate limit exceeded)
 * - 5xx server errors
 * - Network errors
 *
 * Does NOT retry on:
 * - 4xx client errors (except 429)
 *
 * @param ticker - Stock ticker symbol
 * @param startDate - Start date in YYYY-MM-DD format
 * @param endDate - End date in YYYY-MM-DD format
 * @param maxRetries - Maximum number of attempts (default: 3)
 * @param baseDelayMs - Base delay in milliseconds for exponential backoff (default: 1000)
 * @returns Array of Price records, or empty array on failure
 */
export async function fetchWithRetry(
  ticker: string,
  startDate: string,
  endDate: string,
  maxRetries: number = 3,
  baseDelayMs: number = 1000
): Promise<Price[]> {
  const config = getConfig();
  const apiKey = config.tiingoApiKey;

  if (!apiKey) {
    throw new Error('TIINGO_API_KEY not configured');
  }

  const url = `${TIINGO_BASE_URL}/tiingo/daily/${ticker}/prices?startDate=${startDate}&endDate=${endDate}&token=${apiKey}`;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url);

      if (response.ok) {
        const data = (await response.json()) as TiingoOHLCVResponse[];
        return data.map((d) => ({
          ticker: ticker.toUpperCase(),
          date: d.date.split('T')[0],
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
          volume: d.volume,
          adjOpen: d.adjOpen,
          adjHigh: d.adjHigh,
          adjLow: d.adjLow,
          adjClose: d.adjClose,
          adjVolume: d.adjVolume,
          divCash: d.divCash ?? 0,
          splitFactor: d.splitFactor ?? 1,
          fetchedAt: new Date().toISOString(),
        }));
      }

      // Check if we should retry based on status code
      if (!isRetryableStatus(response.status)) {
        // 4xx errors (except 429) - don't retry
        console.warn(`Tiingo API error for ${ticker}: ${response.status} - not retrying`);
        return [];
      }

      // Retryable error - log and continue
      if (attempt < maxRetries) {
        const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
        console.warn(`Retry ${attempt}/${maxRetries} for ${ticker} after ${response.status}`, {
          nextAttemptIn: `${delayMs}ms`,
        });
        await sleep(delayMs);
      }
    } catch (error) {
      // Network error - retry if we have attempts left
      if (attempt < maxRetries) {
        const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
        console.warn(`Retry ${attempt}/${maxRetries} for ${ticker} after network error`, {
          error: error instanceof Error ? error.message : String(error),
          nextAttemptIn: `${delayMs}ms`,
        });
        await sleep(delayMs);
      } else {
        console.error(`Failed to fetch ${ticker} after ${maxRetries} attempts:`, error);
      }
    }
  }

  return [];
}
