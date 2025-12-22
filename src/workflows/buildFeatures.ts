import { proxyActivities, log } from '@temporalio/workflow';
import type { Channel, ChannelFeatures } from '../lib/schema.js';
import type { MentionWithOutcome } from '../lib/features.js';
import {
  calculateAccuracyForWindow,
  calculateMentionsPerVideo,
  calculateSentimentRatio,
  calculateConfidenceAccuracyCorrelation,
  countUniqueValues,
} from '../lib/features.js';

interface FeatureActivities {
  getAllChannels(): Promise<Channel[]>;
  getMentionsWithOutcomesForChannel(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<MentionWithOutcome[]>;
  getVideoCountForChannel(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<number>;
  saveChannelFeatures(features: ChannelFeatures): Promise<void>;
}

const activities = proxyActivities<FeatureActivities>({
  startToCloseTimeout: '1m',
  retry: {
    maximumAttempts: 3,
  },
});

export interface BuildFeaturesInput {
  date: string; // YYYY-MM-DD
}

export interface BuildFeaturesResult {
  date: string;
  channelsProcessed: number;
}

function subtractDays(dateStr: string, days: number): string {
  const date = new Date(dateStr);
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

export async function buildFeaturesWorkflow(
  input: BuildFeaturesInput
): Promise<BuildFeaturesResult> {
  const { date } = input;
  const endDate = new Date(date).toISOString();

  log.info('Starting feature building', { date });

  const channels = await activities.getAllChannels();
  log.info('Found channels', { count: channels.length });

  const windows = [7, 30, 90, 180];

  for (const channel of channels) {
    log.info('Processing channel', { channelId: channel.id });

    // Get data for each window
    const mentionsByWindow: Record<number, MentionWithOutcome[]> = {};
    const videoCountByWindow: Record<number, number> = {};

    for (const days of windows) {
      const startDate = subtractDays(date, days);
      mentionsByWindow[days] = await activities.getMentionsWithOutcomesForChannel(
        channel.id,
        startDate,
        endDate
      );
      videoCountByWindow[days] = await activities.getVideoCountForChannel(
        channel.id,
        startDate,
        endDate
      );
    }

    // Calculate features
    const features: ChannelFeatures = {
      channelId: channel.id,
      date,

      // Accuracy metrics
      accuracy7d: calculateAccuracyForWindow(mentionsByWindow[7]),
      accuracy30d: calculateAccuracyForWindow(mentionsByWindow[30]),
      accuracy90d: calculateAccuracyForWindow(mentionsByWindow[90]),
      accuracy180d: calculateAccuracyForWindow(mentionsByWindow[180]),

      // Volume metrics
      videos7d: videoCountByWindow[7],
      videos30d: videoCountByWindow[30],
      mentionsPerVideo7d: calculateMentionsPerVideo(
        mentionsByWindow[7].length,
        videoCountByWindow[7]
      ),
      mentionsPerVideo30d: calculateMentionsPerVideo(
        mentionsByWindow[30].length,
        videoCountByWindow[30]
      ),

      // Confidence metrics
      avgConfidence7d: mentionsByWindow[7].length > 0
        ? mentionsByWindow[7].reduce((sum, m) => sum + m.confidence, 0) / mentionsByWindow[7].length
        : null,
      confidenceAccuracyCorr30d: calculateConfidenceAccuracyCorrelation(mentionsByWindow[30]),

      // Stability metrics
      accuracyStddev30d: null, // Would need daily accuracy data

      // Sentiment metrics
      sentimentRatio7d: calculateSentimentRatio(mentionsByWindow[7]),

      // Diversity metrics
      uniqueTickers7d: countUniqueValues(mentionsByWindow[7], 'ticker' as any),
      uniqueTickers30d: countUniqueValues(mentionsByWindow[30], 'ticker' as any),
    };

    await activities.saveChannelFeatures(features);

    log.info('Saved features for channel', {
      channelId: channel.id,
      accuracy7d: features.accuracy7d,
      videos7d: features.videos7d,
    });
  }

  log.info('Completed feature building', {
    date,
    channelsProcessed: channels.length,
  });

  return {
    date,
    channelsProcessed: channels.length,
  };
}
