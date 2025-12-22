import { proxyActivities, executeChild, log } from '@temporalio/workflow';
import { backfillWorkflow, type BackfillResult } from './backfill.js';
import type { ChannelConfig } from '../config/channels.js';

interface ConfigActivities {
  loadChannelConfig(path: string): Promise<ChannelConfig[]>;
}

const activities = proxyActivities<ConfigActivities>({
  startToCloseTimeout: '10s',
});

export interface BackfillAllInput {
  configPath: string;
  startDate: string;
  endDate: string;
  maxVideosPerChannel: number;
  tiingoApiKey: string;
  checkDays: number;
  thresholdPct: number;
}

export interface BackfillAllResult {
  channelsProcessed: number;
  totalVideosProcessed: number;
  totalMentionsExtracted: number;
  totalMentionsScored: number;
  results: BackfillResult[];
}

export async function backfillAllWorkflow(
  input: BackfillAllInput
): Promise<BackfillAllResult> {
  const {
    configPath,
    startDate,
    endDate,
    maxVideosPerChannel,
    tiingoApiKey,
    checkDays,
    thresholdPct,
  } = input;

  log.info('Starting backfill for all channels', { startDate, endDate });

  const channels = await activities.loadChannelConfig(configPath);
  log.info('Loaded channels', { count: channels.length });

  const results: BackfillResult[] = [];

  for (const channel of channels) {
    log.info('Starting backfill for channel', { channelId: channel.id, name: channel.name });

    try {
      const result = await executeChild(backfillWorkflow, {
        args: [{
          channelId: channel.id,
          channelName: channel.name,
          startDate,
          endDate,
          maxVideos: maxVideosPerChannel,
          tiingoApiKey,
          checkDays,
          thresholdPct,
        }],
        workflowId: `backfill-${channel.id}-${Date.now()}`,
      });

      results.push(result);

      log.info('Completed backfill for channel', {
        channelId: channel.id,
        videosProcessed: result.videosProcessed,
        mentionsScored: result.mentionsScored,
      });
    } catch (error) {
      log.error('Failed to backfill channel', {
        channelId: channel.id,
        error: String(error),
      });
    }
  }

  const totals = results.reduce(
    (acc, r) => ({
      videos: acc.videos + r.videosProcessed,
      mentions: acc.mentions + r.mentionsExtracted,
      scored: acc.scored + r.mentionsScored,
    }),
    { videos: 0, mentions: 0, scored: 0 }
  );

  log.info('Completed backfill for all channels', {
    channelsProcessed: results.length,
    totalVideosProcessed: totals.videos,
    totalMentionsScored: totals.scored,
  });

  return {
    channelsProcessed: results.length,
    totalVideosProcessed: totals.videos,
    totalMentionsExtracted: totals.mentions,
    totalMentionsScored: totals.scored,
    results,
  };
}
