import { proxyActivities, sleep, log } from '@temporalio/workflow';
import type { BackfillResult } from '../activities/prices.js';

const { backfillPricesForTicker } = proxyActivities<{
  backfillPricesForTicker: (
    ticker: string,
    startDate: string,
    endDate: string
  ) => Promise<BackfillResult>;
}>({
  startToCloseTimeout: '5 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

export interface BackfillReport {
  startDate: string;
  endDate: string;
  tickers: BackfillResult[];
  totalFetched: number;
  totalFailed: number;
}

export async function backfillPricesWorkflow(
  tickers: string[],
  startDate: string,
  endDate: string,
  delayBetweenTickersMs: number = 100
): Promise<BackfillReport> {
  const results: BackfillResult[] = [];
  let failed = 0;

  log.info('Starting price backfill', { tickerCount: tickers.length, startDate, endDate });

  for (const ticker of tickers) {
    try {
      log.info('Backfilling prices for ticker', { ticker });
      const result = await backfillPricesForTicker(ticker, startDate, endDate);
      results.push(result);
      log.info('Completed backfill for ticker', { ticker, fetched: result.fetched });

      // Rate limit to avoid Tiingo throttling
      if (delayBetweenTickersMs > 0) {
        await sleep(delayBetweenTickersMs);
      }
    } catch (error) {
      log.error('Failed to backfill ticker', { ticker, error: String(error) });
      failed++;
    }
  }

  const totalFetched = results.reduce((sum, r) => sum + r.fetched, 0);

  log.info('Completed price backfill', {
    tickersProcessed: results.length,
    totalFetched,
    totalFailed: failed
  });

  return {
    startDate,
    endDate,
    tickers: results,
    totalFetched,
    totalFailed: failed,
  };
}
