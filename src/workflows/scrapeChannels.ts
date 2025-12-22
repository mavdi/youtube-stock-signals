import {
  proxyActivities,
  executeChild,
  sleep,
  log,
} from '@temporalio/workflow';
import { scrapeChannelWorkflow } from './scrapeChannel.js';
import type { ScrapeChannelResult } from './scrapeChannel.js';

interface ConfigActivities {
  loadChannelConfig(path: string): Promise<{ id: string; name: string }[]>;
}

const activities = proxyActivities<ConfigActivities>({
  startToCloseTimeout: '10s',
});

export interface ScrapeChannelsInput {
  configPath: string;
  maxVideosPerChannel: number;
  staggerMs: number;
}

export interface ScrapeChannelsResult {
  channelsProcessed: number;
  totalNewVideos: number;
  results: ScrapeChannelResult[];
}

export async function scrapeChannelsWorkflow(
  input: ScrapeChannelsInput
): Promise<ScrapeChannelsResult> {
  const {
    configPath,
    maxVideosPerChannel = 10,
    staggerMs = 1000,
  } = input;

  // Validate required inputs
  if (!configPath) {
    throw new Error('scrapeChannelsWorkflow: configPath is required');
  }

  log.info('Starting scrapeChannels workflow', { configPath });

  // Load channel configuration
  const channels = await activities.loadChannelConfig(configPath);
  log.info('Loaded channel config', { channelCount: channels.length });

  const results: ScrapeChannelResult[] = [];

  // Process each channel with staggering to avoid rate limits
  for (let i = 0; i < channels.length; i++) {
    const channel = channels[i];

    log.info('Processing channel', {
      index: i + 1,
      total: channels.length,
      channelId: channel.id,
      channelName: channel.name,
    });

    try {
      const result = await executeChild(scrapeChannelWorkflow, {
        args: [{
          channelId: channel.id,
          channelName: channel.name,
          maxVideos: maxVideosPerChannel,
        }],
        workflowId: `scrape-channel-${channel.id}-${Date.now()}`,
      });

      results.push(result);
    } catch (error) {
      log.error('Failed to scrape channel', {
        channelId: channel.id,
        error: String(error),
      });
    }

    // Stagger between channels to avoid rate limiting
    if (staggerMs > 0 && i < channels.length - 1) {
      await sleep(staggerMs);
    }
  }

  const totalNewVideos = results.reduce((sum, r) => sum + r.newVideosCount, 0);

  log.info('Completed scrapeChannels workflow', {
    channelsProcessed: results.length,
    totalNewVideos,
  });

  return {
    channelsProcessed: results.length,
    totalNewVideos,
    results,
  };
}
