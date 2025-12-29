import { proxyActivities, log } from '@temporalio/workflow';
import type { Video, Mention } from '../lib/schema.js';
import type { ExtractionResult } from '../lib/schema.js';
import { normalizeToMarketDate } from '../lib/market-date.js';

interface NormalizeResult {
  original: string;
  normalized: string;
  valid: boolean;
  isEquity: boolean;
  exchange?: string;
}

interface ExtractActivities {
  getVideo(videoId: string): Promise<Video | null>;
  getVideoTranscript(videoId: string): Promise<{ videoId: string; text: string | null }>;
  saveVideo(video: Video): Promise<void>;
  extractMentionsFromTranscript(videoId: string, transcript: string): Promise<ExtractionResult>;
  saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<void>;
  normalizeTicker(ticker: string): Promise<NormalizeResult>;
}

const activities = proxyActivities<ExtractActivities>({
  startToCloseTimeout: '5m',
  retry: {
    maximumAttempts: 2,
    initialInterval: '10s',
  },
});

export interface ExtractVideoInput {
  videoId: string;
}

export interface ExtractVideoResult {
  videoId: string;
  success: boolean;
  skipped?: boolean;
  hasTranscript: boolean;
  mentionsExtracted: number;
  error?: string;
}

export async function extractVideoWorkflow(
  input: ExtractVideoInput
): Promise<ExtractVideoResult> {
  const { videoId } = input;

  log.info('Starting video extraction', { videoId });

  // Get video from database
  const video = await activities.getVideo(videoId);

  if (!video) {
    log.error('Video not found', { videoId });
    return {
      videoId,
      success: false,
      hasTranscript: false,
      mentionsExtracted: 0,
      error: 'Video not found',
    };
  }

  // Skip if already processed
  if (video.processedAt) {
    log.info('Video already processed, skipping', { videoId });
    return {
      videoId,
      success: true,
      skipped: true,
      hasTranscript: Boolean(video.transcript),
      mentionsExtracted: 0,
    };
  }

  // Fetch transcript if not already stored
  let transcript = video.transcript;

  if (!transcript) {
    log.info('Fetching transcript', { videoId });
    const transcriptResult = await activities.getVideoTranscript(videoId);
    transcript = transcriptResult.text;

    // Save transcript to video
    if (transcript) {
      await activities.saveVideo({
        ...video,
        transcript,
      });
    }
  }

  // If no transcript available, mark as processed and return
  if (!transcript) {
    log.info('No transcript available', { videoId });
    // Mark as processed by updating processedAt
    await activities.saveVideo({
      ...video,
      processedAt: new Date().toISOString(),
    });
    return {
      videoId,
      success: true,
      hasTranscript: false,
      mentionsExtracted: 0,
    };
  }

  log.info('Extracting mentions from transcript', { videoId, transcriptLength: transcript.length });

  // Extract mentions using LLM
  const extractedMentions = await activities.extractMentionsFromTranscript(videoId, transcript);

  log.info('Extracted mentions', { videoId, count: extractedMentions.length });

  // Save mentions if any
  if (extractedMentions.length > 0) {
    // Derive mention_date from video published_at
    const mentionDate = normalizeToMarketDate(video.publishedAt);

    // Normalize each ticker before saving
    const mentions: Omit<Mention, 'id'>[] = [];
    for (const m of extractedMentions) {
      const normalizeResult = await activities.normalizeTicker(m.ticker);

      log.info('Normalized ticker', {
        original: m.ticker,
        normalized: normalizeResult.normalized,
        valid: normalizeResult.valid,
        isEquity: normalizeResult.isEquity,
      });

      mentions.push({
        videoId,
        ticker: normalizeResult.normalized,
        sentiment: m.sentiment,
        confidence: m.confidence,
        reasoning: m.reasoning || null,
        extractedAt: new Date().toISOString(),
        mentionDate,
        prediction: m.prediction || null,
        priceTarget: m.priceTarget || null,
        timeframe: m.timeframe || null,
      });
    }

    await activities.saveMentions(mentions);
  }

  // Mark video as processed (include transcript to avoid overwriting it)
  await activities.saveVideo({
    ...video,
    transcript,
    processedAt: new Date().toISOString(),
  });

  return {
    videoId,
    success: true,
    hasTranscript: true,
    mentionsExtracted: extractedMentions.length,
  };
}
