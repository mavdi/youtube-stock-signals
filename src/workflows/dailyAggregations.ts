import { proxyActivities, log } from '@temporalio/workflow';
import type { ChannelFeaturesRow, TickerAggregationRow } from '../activities/aggregations.js';

interface ChannelInfo {
  id: string;
  name: string;
}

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

export interface AggregationsReport {
  date: string;
  channelsProcessed: number;
  tickersProcessed: number;
  skipped: boolean;
  skipReason?: string;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

export async function dailyAggregationsWorkflow(
  date: string
): Promise<AggregationsReport> {
  log.info('Starting daily aggregations', { date });

  // Skip weekends
  if (isWeekend(date)) {
    log.info('Skipping weekend', { date });
    return {
      date,
      channelsProcessed: 0,
      tickersProcessed: 0,
      skipped: true,
      skipReason: 'weekend',
    };
  }

  // Build channel features
  const channels = await activities.getAllChannels();
  log.info('Processing channels', { count: channels.length });

  for (const channel of channels) {
    const features = await activities.calculateChannelFeatures(channel.id, date);
    await activities.saveChannelFeatures(features);
  }

  // Build ticker aggregations
  const tickers = await activities.getActiveTickers(date);
  log.info('Processing tickers', { count: tickers.length });

  for (const ticker of tickers) {
    const agg = await activities.calculateTickerAggregation(ticker, date);
    await activities.saveTickerAggregation(agg);
  }

  log.info('Daily aggregations complete', {
    channelsProcessed: channels.length,
    tickersProcessed: tickers.length,
  });

  return {
    date,
    channelsProcessed: channels.length,
    tickersProcessed: tickers.length,
    skipped: false,
  };
}
