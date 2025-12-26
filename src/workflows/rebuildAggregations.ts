import { proxyActivities, log } from '@temporalio/workflow';
import type { ChannelFeaturesRow, TickerAggregationRow, ChannelInfo } from '../activities/aggregations.js';

const activities = proxyActivities<{
  getAllChannels: () => Promise<ChannelInfo[]>;
  calculateChannelFeatures: (channelId: string, date: string) => Promise<ChannelFeaturesRow>;
  saveChannelFeatures: (features: ChannelFeaturesRow) => Promise<void>;
  getActiveTickers: (date: string) => Promise<string[]>;
  calculateTickerAggregation: (ticker: string, date: string) => Promise<TickerAggregationRow>;
  saveTickerAggregation: (agg: TickerAggregationRow) => Promise<void>;
}>({
  startToCloseTimeout: '10 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

export interface RebuildAggregationsReport {
  startDate: string;
  endDate: string;
  daysProcessed: number;
  channelSnapshots: number;
  tickerSnapshots: number;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

export function getDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');

  while (current <= end) {
    dates.push(current.toISOString().split('T')[0]);
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}

export async function rebuildAggregationsWorkflow(
  startDate: string,
  endDate: string
): Promise<RebuildAggregationsReport> {
  log.info('Starting rebuild aggregations', { startDate, endDate });

  const dates = getDateRange(startDate, endDate);
  let channelSnapshots = 0;
  let tickerSnapshots = 0;
  let daysProcessed = 0;

  for (const date of dates) {
    // Skip weekends
    if (isWeekend(date)) continue;

    daysProcessed++;
    log.info('Processing date', { date, progress: `${daysProcessed}/${dates.length}` });

    // Build channel features
    const channels = await activities.getAllChannels();
    for (const channel of channels) {
      const features = await activities.calculateChannelFeatures(channel.id, date);
      await activities.saveChannelFeatures(features);
      channelSnapshots++;
    }

    // Build ticker aggregations
    const tickers = await activities.getActiveTickers(date);
    for (const ticker of tickers) {
      const agg = await activities.calculateTickerAggregation(ticker, date);
      await activities.saveTickerAggregation(agg);
      tickerSnapshots++;
    }
  }

  log.info('Rebuild aggregations complete', {
    daysProcessed,
    channelSnapshots,
    tickerSnapshots,
  });

  return {
    startDate,
    endDate,
    daysProcessed,
    channelSnapshots,
    tickerSnapshots,
  };
}
