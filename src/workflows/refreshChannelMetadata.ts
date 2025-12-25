import { proxyActivities } from '@temporalio/workflow';
import type { Channel } from '../lib/schema.js';
import type { ChannelMetadata } from '../activities/youtube.js';

interface RefreshChannelMetadataActivities {
  getAllChannels(): Promise<Channel[]>;
  fetchChannelMetadata(channelId: string): Promise<ChannelMetadata>;
  updateChannelMetadata(channelId: string, metadata: ChannelMetadata): Promise<void>;
}

const activities = proxyActivities<RefreshChannelMetadataActivities>({
  startToCloseTimeout: '2 minutes',
  retry: { maximumAttempts: 2 },
});

export interface RefreshChannelMetadataResult {
  updated: number;
  failed: number;
  channels: string[];
}

/**
 * Workflow to refresh metadata for all channels.
 * Should be scheduled weekly.
 */
export async function refreshChannelMetadataWorkflow(): Promise<RefreshChannelMetadataResult> {
  const channels = await activities.getAllChannels();

  let updated = 0;
  let failed = 0;
  const updatedChannels: string[] = [];

  for (const channel of channels) {
    try {
      const metadata = await activities.fetchChannelMetadata(channel.id);
      await activities.updateChannelMetadata(channel.id, metadata);
      updated++;
      updatedChannels.push(channel.id);
    } catch (error) {
      console.error(`Failed to update metadata for ${channel.id}:`, error);
      failed++;
    }
  }

  return {
    updated,
    failed,
    channels: updatedChannels,
  };
}
