import { proxyActivities, log } from '@temporalio/workflow';
import type { YouTubeVideo, YouTubeTranscript } from '../lib/youtube-types.js';
import type { Video, Mention, Price, Outcome } from '../lib/schema.js';
import type { ExtractionResult } from '../lib/schema.js';
import { calculateAccuracy, addDays } from '../lib/scoring.js';
import { normalizeToMarketDate } from '../lib/market-date.js';

interface BackfillActivities {
  // Channel
  upsertChannel(channel: { id: string; name: string; addedAt: string }): Promise<void>;

  // YouTube
  listChannelVideosInRange(
    channelId: string,
    startDate: string,
    endDate: string,
    maxVideos: number
  ): Promise<YouTubeVideo[]>;
  getVideoTranscript(videoId: string): Promise<YouTubeTranscript>;

  // Database
  getVideo(videoId: string): Promise<Video | null>;
  saveVideo(video: Video): Promise<void>;
  saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<number[]>;
  markVideoProcessed(videoId: string, processedAt: string): Promise<void>;

  // LLM
  extractMentionsFromTranscript(videoId: string, transcript: string): Promise<ExtractionResult>;

  // Prices
  fetchPriceRange(
    ticker: string,
    startDate: string,
    endDate: string
  ): Promise<Price[]>;
  savePrices(prices: Price[]): Promise<void>;
  getPrice(ticker: string, date: string): Promise<Price | null>;

  // Scoring
  saveOutcome(outcome: Outcome): Promise<void>;
}

const activities = proxyActivities<BackfillActivities>({
  startToCloseTimeout: '5m',
  retry: {
    maximumAttempts: 3,
    initialInterval: '30s',
  },
});

export interface BackfillInput {
  channelId: string;
  channelName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  maxVideos: number;
  checkDays: number;
  thresholdPct: number;
}

export interface BackfillResult {
  channelId: string;
  videosFound: number;
  videosProcessed: number;
  videosSkipped: number;
  videosWithoutTranscript: number;
  mentionsExtracted: number;
  mentionsScored: number;
}

export async function backfillWorkflow(input: BackfillInput): Promise<BackfillResult> {
  const {
    channelId,
    channelName,
    startDate,
    endDate,
    maxVideos = 50,
    checkDays = 30,
    thresholdPct = 5,
  } = input;

  // Validate required inputs
  if (!channelId) {
    throw new Error('backfillWorkflow: channelId is required');
  }
  if (!channelName) {
    throw new Error('backfillWorkflow: channelName is required');
  }
  if (!startDate) {
    throw new Error('backfillWorkflow: startDate is required');
  }
  if (!endDate) {
    throw new Error('backfillWorkflow: endDate is required');
  }

  log.info('Starting backfill', { channelId, startDate, endDate });

  // Ensure channel exists
  await activities.upsertChannel({
    id: channelId,
    name: channelName,
    addedAt: new Date().toISOString(),
  });

  // Fetch all videos in date range
  const videos = await activities.listChannelVideosInRange(
    channelId,
    startDate,
    endDate,
    maxVideos
  );

  log.info('Found videos in range', { count: videos.length });

  let videosProcessed = 0;
  let videosSkipped = 0;
  let videosWithoutTranscript = 0;
  let totalMentionsExtracted = 0;
  let totalMentionsScored = 0;

  for (const video of videos) {
    log.info('Processing video', { videoId: video.id, title: video.title });

    // Check if already processed
    const existing = await activities.getVideo(video.id);
    if (existing?.processedAt) {
      log.info('Video already processed, skipping', { videoId: video.id });
      videosSkipped++;
      continue;
    }

    // Save video if new
    if (!existing) {
      await activities.saveVideo({
        id: video.id,
        channelId: video.channelId,
        title: video.title,
        publishedAt: video.publishedAt,
        transcript: null,
        processedAt: null,
      });
    }

    // Fetch transcript
    const transcriptResult = await activities.getVideoTranscript(video.id);

    if (!transcriptResult.text) {
      log.info('No transcript available', { videoId: video.id });
      await activities.markVideoProcessed(video.id, new Date().toISOString());
      videosWithoutTranscript++;
      videosProcessed++;
      continue;
    }

    // Save transcript
    await activities.saveVideo({
      id: video.id,
      channelId: video.channelId,
      title: video.title,
      publishedAt: video.publishedAt,
      transcript: transcriptResult.text,
      processedAt: null,
    });

    // Extract mentions
    const extractedMentions = await activities.extractMentionsFromTranscript(
      video.id,
      transcriptResult.text
    );

    log.info('Extracted mentions', { videoId: video.id, count: extractedMentions.length });

    if (extractedMentions.length > 0) {
      // Save mentions
      const mentionDate = normalizeToMarketDate(video.publishedAt);
      const mentions: Omit<Mention, 'id'>[] = extractedMentions.map((m) => ({
        videoId: video.id,
        ticker: m.ticker,
        sentiment: m.sentiment,
        confidence: m.confidence,
        reasoning: m.reasoning || null,
        extractedAt: new Date().toISOString(),
        mentionDate,
      }));

      const mentionIds = await activities.saveMentions(mentions);
      totalMentionsExtracted += extractedMentions.length;

      // Fetch and save historical prices for each ticker
      const tickers = [...new Set(extractedMentions.map((m) => m.ticker))];
      const videoDate = video.publishedAt.split('T')[0];
      const scoreDate = addDays(video.publishedAt, checkDays);

      for (const ticker of tickers) {
        const prices = await activities.fetchPriceRange(
          ticker,
          videoDate,
          scoreDate
        );

        if (prices.length > 0) {
          await activities.savePrices(prices);
        }
      }

      // Score each mention immediately (since we have historical data)
      for (let i = 0; i < extractedMentions.length; i++) {
        const mention = extractedMentions[i];

        const priceAtVideo = await activities.getPrice(mention.ticker, videoDate);
        const priceAtCheck = await activities.getPrice(mention.ticker, scoreDate);

        if (priceAtVideo && priceAtCheck) {
          const result = calculateAccuracy({
            sentiment: mention.sentiment,
            priceAtVideo: priceAtVideo.close,
            priceAtCheck: priceAtCheck.close,
            thresholdPct,
          });

          await activities.saveOutcome({
            mentionId: mentionIds[i],
            priceAtVideo: priceAtVideo.close,
            priceAtCheck: priceAtCheck.close,
            pctChange: result.pctChange,
            correct: result.correct,
            scoredAt: new Date().toISOString(),
          });

          totalMentionsScored++;

          log.info('Scored mention', {
            ticker: mention.ticker,
            sentiment: mention.sentiment,
            pctChange: result.pctChange.toFixed(2),
            correct: result.correct,
          });
        }
      }
    }

    await activities.markVideoProcessed(video.id, new Date().toISOString());
    videosProcessed++;
  }

  log.info('Completed backfill', {
    channelId,
    videosProcessed,
    videosSkipped,
    mentionsExtracted: totalMentionsExtracted,
    mentionsScored: totalMentionsScored,
  });

  return {
    channelId,
    videosFound: videos.length,
    videosProcessed,
    videosSkipped,
    videosWithoutTranscript,
    mentionsExtracted: totalMentionsExtracted,
    mentionsScored: totalMentionsScored,
  };
}
