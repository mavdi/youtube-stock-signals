import { proxyActivities, log } from '@temporalio/workflow';
import type { Mention, Price, Outcome } from '../lib/schema.js';
import { calculateAccuracy, addDays } from '../lib/scoring.js';

interface ScoringActivities {
  getUnscoredMentionsOlderThan(days: number): Promise<(Mention & { videoPublishedAt: string })[]>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  saveOutcome(outcome: Outcome): Promise<void>;
}

const activities = proxyActivities<ScoringActivities>({
  startToCloseTimeout: '30s',
  retry: {
    maximumAttempts: 3,
  },
});

export interface ScoreAccuracyInput {
  checkDays: number; // Days to wait before scoring (e.g., 14)
  thresholdPct: number; // Price move threshold (e.g., 2%)
}

export interface ScoreAccuracyResult {
  mentionsProcessed: number;
  mentionsScored: number;
  mentionsSkipped: number;
  correctCount: number;
  incorrectCount: number;
}

export async function scoreAccuracyWorkflow(
  input: ScoreAccuracyInput
): Promise<ScoreAccuracyResult> {
  const { checkDays, thresholdPct } = input;

  log.info('Starting accuracy scoring', { checkDays, thresholdPct });

  // Get all unscored mentions older than checkDays
  const mentions = await activities.getUnscoredMentionsOlderThan(checkDays);
  log.info('Found unscored mentions', { count: mentions.length });

  let mentionsScored = 0;
  let mentionsSkipped = 0;
  let correctCount = 0;
  let incorrectCount = 0;

  for (const mention of mentions) {
    const videoDate = mention.videoPublishedAt.split('T')[0];
    const checkDate = addDays(mention.videoPublishedAt, checkDays);

    // Get prices at video date and check date
    const priceAtVideo = await activities.getPrice(mention.ticker, videoDate);
    const priceAtCheck = await activities.getPrice(mention.ticker, checkDate);

    if (!priceAtVideo || !priceAtCheck) {
      log.warn('Missing price data, skipping', {
        mentionId: mention.id,
        ticker: mention.ticker,
        hasVideoPrice: Boolean(priceAtVideo),
        hasCheckPrice: Boolean(priceAtCheck),
      });
      mentionsSkipped++;
      continue;
    }

    // Calculate accuracy
    const result = calculateAccuracy({
      sentiment: mention.sentiment as 'bullish' | 'bearish',
      priceAtVideo: priceAtVideo.close,
      priceAtCheck: priceAtCheck.close,
      thresholdPct,
    });

    // Save outcome
    await activities.saveOutcome({
      mentionId: mention.id!,
      priceAtVideo: priceAtVideo.close,
      priceAtCheck: priceAtCheck.close,
      pctChange: result.pctChange,
      correct: result.correct,
      scoredAt: new Date().toISOString(),
    });

    mentionsScored++;
    if (result.correct) {
      correctCount++;
    } else {
      incorrectCount++;
    }

    log.info('Scored mention', {
      mentionId: mention.id,
      ticker: mention.ticker,
      sentiment: mention.sentiment,
      pctChange: result.pctChange.toFixed(2),
      correct: result.correct,
    });
  }

  log.info('Completed accuracy scoring', {
    mentionsProcessed: mentions.length,
    mentionsScored,
    mentionsSkipped,
    correctCount,
    incorrectCount,
  });

  return {
    mentionsProcessed: mentions.length,
    mentionsScored,
    mentionsSkipped,
    correctCount,
    incorrectCount,
  };
}
