import { proxyActivities, log } from '@temporalio/workflow';
import type * as activities from '../activities/features.js';

const featureActivities = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 minutes',
  retry: {
    maximumAttempts: 1,
  },
});

export interface FeatureBuildReport {
  date: string;
  mentionsProcessed: number;
  errors: string[];
  skipped: boolean;
  skipReason?: string;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T12:00:00Z');
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Daily workflow to build/rebuild prediction features for all mentions.
 */
export async function dailyFeatureBuildWorkflow(date: string): Promise<FeatureBuildReport> {
  log.info('Starting daily feature build', { date });

  if (isWeekend(date)) {
    log.info('Skipping feature build (weekend)', { date });
    return {
      date,
      mentionsProcessed: 0,
      errors: [],
      skipped: true,
      skipReason: 'weekend',
    };
  }

  const mentionIds = await featureActivities.getMentionsForFeatureBuild();
  log.info('Found mentions for feature build', { count: mentionIds.length });

  let processed = 0;
  const errors: string[] = [];

  for (const mentionId of mentionIds) {
    try {
      const features = await featureActivities.buildPredictionFeatures(mentionId);
      await featureActivities.savePredictionFeatures(features);
      processed++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`mention ${mentionId}: ${msg}`);
      log.warn('Failed to build features for mention', { mentionId, error: msg });
    }
  }

  log.info('Feature build complete', { processed, errors: errors.length });

  return {
    date,
    mentionsProcessed: processed,
    errors,
    skipped: false,
  };
}
