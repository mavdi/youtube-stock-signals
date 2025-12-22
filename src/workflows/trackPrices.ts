import { proxyActivities, sleep, log } from '@temporalio/workflow';
import type { Price } from '../lib/schema.js';

interface PriceActivities {
  getRecentMentionTickers(days: number): Promise<string[]>;
  fetchDailyPrices(tickers: string[], date: string, apiKey: string): Promise<Price[]>;
  savePrices(prices: Price[]): Promise<void>;
}

const activities = proxyActivities<PriceActivities>({
  startToCloseTimeout: '30s',
  retry: {
    maximumAttempts: 5,
    initialInterval: '1m',
    maximumInterval: '10m',
  },
});

export interface TrackPricesInput {
  date: string; // YYYY-MM-DD
  tiingoApiKey: string;
  lookbackDays: number;
  batchSize?: number;
  batchDelayMs?: number;
}

export interface TrackPricesResult {
  date: string;
  tickersProcessed: number;
  pricesSaved: number;
}

export async function trackPricesWorkflow(
  input: TrackPricesInput
): Promise<TrackPricesResult> {
  const {
    date,
    tiingoApiKey,
    lookbackDays,
    batchSize = 10,
    batchDelayMs = 5000,
  } = input;

  log.info('Starting price tracking', { date, lookbackDays });

  // Get all tickers with recent mentions
  const tickers = await activities.getRecentMentionTickers(lookbackDays);
  log.info('Found active tickers', { count: tickers.length });

  if (tickers.length === 0) {
    return {
      date,
      tickersProcessed: 0,
      pricesSaved: 0,
    };
  }

  // Process in batches to respect rate limits
  const allPrices: Price[] = [];

  for (let i = 0; i < tickers.length; i += batchSize) {
    const batch = tickers.slice(i, i + batchSize);
    log.info('Processing batch', { batchIndex: Math.floor(i / batchSize), batchSize: batch.length });

    const prices = await activities.fetchDailyPrices(batch, date, tiingoApiKey);
    allPrices.push(...prices);

    // Delay between batches (except for last batch)
    if (i + batchSize < tickers.length && batchDelayMs > 0) {
      await sleep(batchDelayMs);
    }
  }

  // Save all prices
  if (allPrices.length > 0) {
    await activities.savePrices(allPrices);
  }

  log.info('Completed price tracking', {
    date,
    tickersProcessed: tickers.length,
    pricesSaved: allPrices.length,
  });

  return {
    date,
    tickersProcessed: tickers.length,
    pricesSaved: allPrices.length,
  };
}
