import { proxyActivities, log } from '@temporalio/workflow';
import type { YouTubeVideo, YouTubeTranscript } from '../lib/youtube-types.js';
import type { Video, Mention, Price, OutcomeV2 } from '../lib/schema.js';
import type { ExtractionResult } from '../lib/schema.js';
import { VALIDATION_WINDOWS } from '../lib/schema.js';
import { calculateOutcome } from '../lib/validation.js';
import { addDays } from '../lib/scoring.js';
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
  getSpyPrice(date: string): Promise<Price | null>;

  // Scoring (V2 multi-window)
  saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void>;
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
  checkDays: number; // Kept for backward compatibility but ignored - uses VALIDATION_WINDOWS
  thresholdPct: number; // Kept for backward compatibility but ignored - uses dynamic threshold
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

  // Get max window for price range calculation
  const maxWindow = Math.max(...VALIDATION_WINDOWS);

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

      // Fetch and save historical prices for each ticker (for all windows)
      const tickers = [...new Set(extractedMentions.map((m) => m.ticker))];
      const videoDate = video.publishedAt.split('T')[0];
      const maxScoreDate = addDays(video.publishedAt, maxWindow);

      for (const ticker of tickers) {
        const prices = await activities.fetchPriceRange(
          ticker,
          videoDate,
          maxScoreDate
        );

        if (prices.length > 0) {
          await activities.savePrices(prices);
        }
      }

      // Also fetch SPY prices for the same range (for benchmark calculation)
      const spyPrices = await activities.fetchPriceRange('SPY', videoDate, maxScoreDate);
      if (spyPrices.length > 0) {
        await activities.savePrices(spyPrices);
      }

      // Score each mention for ALL VALIDATION_WINDOWS
      for (let i = 0; i < extractedMentions.length; i++) {
        const mention = extractedMentions[i];
        const outcomes: Omit<OutcomeV2, 'id'>[] = [];

        // Get price at mention date
        const priceAtMention = await activities.getPrice(mention.ticker, videoDate);
        const spyAtMention = await activities.getSpyPrice(videoDate);

        if (!priceAtMention || !spyAtMention) {
          log.info('Missing price data at mention date, skipping', {
            ticker: mention.ticker,
            hasTicker: !!priceAtMention,
            hasSpy: !!spyAtMention,
          });
          continue;
        }

        // Calculate outcome for each window
        for (const windowDays of VALIDATION_WINDOWS) {
          const windowDate = addDays(video.publishedAt, windowDays);
          const priceAtWindow = await activities.getPrice(mention.ticker, windowDate);
          const spyAtWindow = await activities.getSpyPrice(windowDate);

          if (!priceAtWindow || !spyAtWindow) {
            log.info('Missing price data for window, skipping', {
              ticker: mention.ticker,
              windowDays,
              hasTickerPrice: !!priceAtWindow,
              hasSpyPrice: !!spyAtWindow,
            });
            continue;
          }

          const result = calculateOutcome(
            mention.sentiment,
            priceAtMention.close,
            priceAtWindow.close,
            spyAtMention.close,
            spyAtWindow.close,
            windowDays,
            null // Use baseline volatility
          );

          outcomes.push({
            mentionId: mentionIds[i],
            windowDays,
            priceAtMention: priceAtMention.close,
            priceAtWindow: priceAtWindow.close,
            spyAtMention: spyAtMention.close,
            spyAtWindow: spyAtWindow.close,
            tickerReturn: result.tickerReturn,
            spyReturn: result.spyReturn,
            excessReturn: result.excessReturn,
            hit: result.hit,
            thresholdUsed: result.thresholdUsed,
            status: 'validated',
            mentionDate: videoDate,
            windowDate,
            scoredAt: new Date().toISOString(),
          });
        }

        // Save all outcomes for this mention
        if (outcomes.length > 0) {
          await activities.saveOutcomesV2(outcomes);
          totalMentionsScored++;

          log.info('Scored mention for all windows', {
            ticker: mention.ticker,
            sentiment: mention.sentiment,
            windowsScored: outcomes.length,
            windows: outcomes.map(o => o.windowDays),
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
