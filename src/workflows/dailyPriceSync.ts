import { proxyActivities, log } from '@temporalio/workflow';
import { BASELINE_TICKERS } from '../config/baseline-tickers.js';
import type { BackfillResult } from '../activities/prices.js';

const activities = proxyActivities<{
  getDistinctMentionTickers: () => Promise<string[]>;
  backfillPricesForTicker: (
    ticker: string,
    startDate: string,
    endDate: string
  ) => Promise<BackfillResult>;
}>({
  startToCloseTimeout: '10 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

export interface DailySyncResult {
  date: string;
  tickerCount: number;
  totalFetched: number;
  totalFailed: number;
  skipped: boolean;
  skipReason?: string;
  results: BackfillResult[];
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6; // Sunday = 0, Saturday = 6
}

export async function dailyPriceSyncWorkflow(
  date: string
): Promise<DailySyncResult> {
  log.info('Starting daily price sync', { date });

  // Skip weekends (no trading)
  if (isWeekend(date)) {
    log.info('Skipping weekend', { date });
    return {
      date,
      tickerCount: 0,
      totalFetched: 0,
      totalFailed: 0,
      skipped: true,
      skipReason: 'weekend',
      results: [],
    };
  }

  // Get all unique tickers from mentions
  const mentionTickers = await activities.getDistinctMentionTickers();
  log.info('Got mention tickers', { count: mentionTickers.length });

  // Combine with baseline tickers and deduplicate
  const allTickers = [...new Set([...BASELINE_TICKERS, ...mentionTickers])];
  log.info('Combined tickers for sync', { count: allTickers.length });

  // Backfill prices for each ticker
  const results: BackfillResult[] = [];
  let failed = 0;

  for (const ticker of allTickers) {
    try {
      log.info('Syncing prices for ticker', { ticker, date });
      const result = await activities.backfillPricesForTicker(ticker, date, date);
      results.push(result);
      log.info('Completed sync for ticker', { ticker, fetched: result.fetched });
    } catch (error) {
      log.error('Failed to sync ticker', { ticker, error: String(error) });
      failed++;
    }
  }

  const totalFetched = results.reduce((sum, r) => sum + r.fetched, 0);

  log.info('Completed daily price sync', {
    date,
    tickerCount: allTickers.length,
    totalFetched,
    totalFailed: failed,
  });

  return {
    date,
    tickerCount: allTickers.length,
    totalFetched,
    totalFailed: failed,
    skipped: false,
    results,
  };
}
