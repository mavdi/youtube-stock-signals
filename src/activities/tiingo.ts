import type { Price } from '../lib/schema.js';
import { getConfig } from '../config/env.js';

const TIINGO_BASE_URL = 'https://api.tiingo.com';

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

      const data = (await response.json()) as TiingoPriceResponse[];

      if (data.length > 0) {
        prices.push({
          ticker: ticker.toUpperCase(),
          date: formatDate(data[0].date),
          close: data[0].adjClose ?? data[0].close,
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

    const data = (await response.json()) as TiingoPriceResponse[];

    return data.map((d) => ({
      ticker: ticker.toUpperCase(),
      date: formatDate(d.date),
      close: d.adjClose ?? d.close,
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
