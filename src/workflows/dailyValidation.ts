import { proxyActivities, log } from '@temporalio/workflow';
import type { PendingMention } from '../activities/db.js';
import type { Price, OutcomeV2 } from '../lib/schema.js';
import { VALIDATION_WINDOWS } from '../lib/schema.js';
import { calculateOutcome } from '../lib/validation.js';
import { getValidatableWindows, getPricesWithBaseline, type PriceLookupDb } from '../lib/price-lookup.js';

interface ValidationActivities {
  getMentionsWithPendingValidation(today: string): Promise<PendingMention[]>;
  getScoredWindowsForMention(mentionId: number): Promise<number[]>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  getClosestPrice(ticker: string, date: string, lookbackDays?: number): Promise<Price | null>;
  saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void>;
}

const activities = proxyActivities<ValidationActivities>({
  startToCloseTimeout: '2m',
  retry: {
    maximumAttempts: 3,
  },
});

export interface ValidationReport {
  date: string;
  mentionsProcessed: number;
  windowsScored: number;
  windowsSkipped: number;
  errors: string[];
}

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export async function dailyValidationWorkflow(
  date: string
): Promise<ValidationReport> {
  log.info('Starting daily validation', { date });

  const pending = await activities.getMentionsWithPendingValidation(date);
  log.info('Found pending validations', { count: pending.length });

  let totalScored = 0;
  let totalSkipped = 0;
  const errors: string[] = [];

  for (const mention of pending) {
    try {
      const result = await validateMention(mention, date);
      totalScored += result.scored;
      totalSkipped += result.skipped;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`Mention ${mention.mentionId}: ${msg}`);
      log.error('Failed to validate mention', { mentionId: mention.mentionId, error: msg });
    }
  }

  log.info('Completed daily validation', {
    mentionsProcessed: pending.length,
    windowsScored: totalScored,
    windowsSkipped: totalSkipped,
    errors: errors.length,
  });

  return {
    date,
    mentionsProcessed: pending.length,
    windowsScored: totalScored,
    windowsSkipped: totalSkipped,
    errors,
  };
}

async function validateMention(
  mention: PendingMention,
  today: string
): Promise<{ scored: number; skipped: number }> {
  const { mentionId, ticker, sentiment, mentionDate, scoredWindows } = mention;

  // Which windows are mature and not already scored?
  const matureWindows = getValidatableWindows(mentionDate, VALIDATION_WINDOWS, today);
  const windowsToScore = matureWindows.filter(w => !scoredWindows.includes(w));

  if (windowsToScore.length === 0) {
    return { scored: 0, skipped: 0 };
  }

  // Need T+0 for all calculations
  const allWindows = [0, ...windowsToScore];

  // Get prices - build a minimal db adapter for price-lookup functions
  const dbAdapter: PriceLookupDb = {
    getPrice: activities.getPrice,
    getClosestPrice: activities.getClosestPrice,
  };

  const prices = await getPricesWithBaseline(ticker, mentionDate, allWindows, dbAdapter);

  // Check we have T+0 prices
  const tickerT0 = prices.ticker[0];
  const spyT0 = prices.baseline[0];

  if (!tickerT0 || !spyT0) {
    log.warn('Missing base prices', { mentionId, ticker });
    return { scored: 0, skipped: windowsToScore.length };
  }

  const outcomes: Omit<OutcomeV2, 'id'>[] = [];
  let skipped = 0;

  for (const windowDays of windowsToScore) {
    const tickerTW = prices.ticker[windowDays];
    const spyTW = prices.baseline[windowDays];

    if (!tickerTW || !spyTW) {
      log.warn('Missing window prices', { mentionId, ticker, windowDays });
      skipped++;
      continue;
    }

    const calc = calculateOutcome(
      sentiment,
      tickerT0.price,
      tickerTW.price,
      spyT0.price,
      spyTW.price,
      windowDays,
      null // Use baseline volatility
    );

    outcomes.push({
      mentionId,
      windowDays,
      priceAtMention: tickerT0.price,
      priceAtWindow: tickerTW.price,
      spyAtMention: spyT0.price,
      spyAtWindow: spyTW.price,
      tickerReturn: calc.tickerReturn,
      spyReturn: calc.spyReturn,
      excessReturn: calc.excessReturn,
      hit: calc.hit,
      thresholdUsed: calc.thresholdUsed,
      status: 'validated',
      mentionDate,
      windowDate: addDays(mentionDate, windowDays),
      scoredAt: new Date().toISOString(),
    });
  }

  if (outcomes.length > 0) {
    await activities.saveOutcomesV2(outcomes);
  }

  return { scored: outcomes.length, skipped };
}
