import { proxyActivities } from '@temporalio/workflow';
import type * as tiingoActivities from '../activities/tiingo-tickers.js';
import type * as tickerActivities from '../activities/tickers.js';

const { fetchTiingoSupportedTickers } = proxyActivities<typeof tiingoActivities>({
  startToCloseTimeout: '5 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

const { upsertValidTickers } = proxyActivities<typeof tickerActivities>({
  startToCloseTimeout: '2 minutes',
});

export interface RefreshValidTickersResult {
  tickerCount: number;
  stockCount: number;
  refreshedAt: string;
}

/**
 * Workflow to refresh the valid tickers cache from Tiingo.
 *
 * Should be scheduled to run weekly.
 */
export async function refreshValidTickersWorkflow(): Promise<RefreshValidTickersResult> {
  // Fetch all supported tickers from Tiingo
  const allTickers = await fetchTiingoSupportedTickers();

  // Count stocks for reporting
  const stockTickers = allTickers.filter((t) => t.assetType === 'Stock');

  // Upsert all tickers (including non-stocks for validation)
  await upsertValidTickers(allTickers);

  return {
    tickerCount: allTickers.length,
    stockCount: stockTickers.length,
    refreshedAt: new Date().toISOString(),
  };
}
