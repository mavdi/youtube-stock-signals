import { proxyActivities, executeChild, log } from '@temporalio/workflow';
import type { YouTubeVideo } from '../lib/youtube-types.js';
import type { Video } from '../lib/schema.js';
import { extractVideoWorkflow } from './extractVideo.js';

/**
 * Normalize any date string to UTC date (YYYY-MM-DD).
 * Handles both ISO strings and date-only strings.
 */
function normalizeToUTCDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toISOString().split('T')[0];
}

interface ScrapeActivities {
  listChannelVideos(channelId: string, maxVideos: number): Promise<YouTubeVideo[]>;
  getLatestVideoDate(channelId: string): Promise<string | null>;
  saveVideo(video: Video): Promise<void>;
  upsertChannel(channel: { id: string; name: string; addedAt: string }): Promise<void>;
}

const activities = proxyActivities<ScrapeActivities>({
  startToCloseTimeout: '2m',
  retry: {
    maximumAttempts: 3,
    initialInterval: '30s',
    backoffCoefficient: 2,
  },
});

export interface ScrapeChannelInput {
  channelId: string;
  channelName: string;
  maxVideos: number;
  triggerExtraction?: boolean;
}

export interface ScrapeChannelResult {
  channelId: string;
  videosFound: number;
  newVideosCount: number;
  extractionsTriggered: number;
}

export async function scrapeChannelWorkflow(
  input: ScrapeChannelInput
): Promise<ScrapeChannelResult> {
  const {
    channelId,
    channelName,
    maxVideos = 10,
    triggerExtraction = true,
  } = input;

  // Validate required inputs
  if (!channelId) {
    throw new Error('scrapeChannelWorkflow: channelId is required');
  }
  if (!channelName) {
    throw new Error('scrapeChannelWorkflow: channelName is required');
  }

  log.info('Starting channel scrape', { channelId, channelName });

  // Ensure channel exists in DB
  await activities.upsertChannel({
    id: channelId,
    name: channelName,
    addedAt: new Date().toISOString(),
  });

  // Get the latest video we've already scraped
  const latestDate = await activities.getLatestVideoDate(channelId);
  log.info('Latest video date', { channelId, latestDate });

  // Fetch videos from YouTube
  const videos = await activities.listChannelVideos(channelId, maxVideos);
  log.info('Fetched videos from YouTube', { channelId, count: videos.length });

  // Filter to only new videos using normalized dates to avoid timezone issues
  const newVideos = latestDate
    ? videos.filter((v) => normalizeToUTCDate(v.publishedAt) > normalizeToUTCDate(latestDate))
    : videos;

  log.info('New videos to save', { channelId, count: newVideos.length });

  // Save each new video and optionally trigger extraction
  let extractionsTriggered = 0;

  for (const video of newVideos) {
    await activities.saveVideo({
      id: video.id,
      channelId: video.channelId,
      title: video.title,
      publishedAt: video.publishedAt,
      transcript: null,
      processedAt: null,
    });

    // Trigger extraction workflow for each new video
    if (triggerExtraction) {
      try {
        await executeChild(extractVideoWorkflow, {
          args: [{
            videoId: video.id,
          }],
          workflowId: `extract-video-${video.id}-${Date.now()}`,
        });
        extractionsTriggered++;
        log.info('Triggered extraction for video', { videoId: video.id });
      } catch (error) {
        log.error('Failed to trigger extraction', { videoId: video.id, error: String(error) });
      }
    }
  }

  return {
    channelId,
    videosFound: videos.length,
    newVideosCount: newVideos.length,
    extractionsTriggered,
  };
}
