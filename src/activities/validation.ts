import type { DbActivities } from './db.js';
import type { DelistingInfo } from './tickers.js';
import { VALIDATION_WINDOWS } from '../lib/schema.js';
import { calculateOutcome } from '../lib/validation.js';
import { getPriceAt, type PriceLookupDb } from '../lib/price-lookup.js';

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

/**
 * Resolve outcomes for a delisted ticker.
 * Uses price-based logic, not simple sentiment mapping.
 *
 * For each mention of the delisted ticker:
 * - Skips windows that were already scored
 * - Skips windows that would have completed before the delisting date
 * - Creates 'delisted' outcomes for windows that extend past the delisting date
 *   using the delisting date as the endpoint
 */
export async function resolveDelistedOutcomes(
  info: DelistingInfo,
  db: DbActivities
): Promise<void> {
  const { ticker, endDate } = info;

  // Get all mentions for this ticker
  const allMentions = await db.getMentionsByTicker(ticker);

  // Create a price lookup adapter from DbActivities
  const priceLookupDb: PriceLookupDb = {
    getPrice: db.getPrice.bind(db),
    getClosestPrice: db.getClosestPrice.bind(db),
  };

  for (const mention of allMentions) {
    // Skip mentions without mentionDate
    if (!mention.mentionDate) continue;

    // Get already scored windows for this mention
    const scoredWindows = await db.getScoredWindowsForMention(mention.id!);

    // Get price at mention date
    const priceAtMention = await getPriceAt(ticker, mention.mentionDate, priceLookupDb);
    if (!priceAtMention) continue;

    for (const windowDays of VALIDATION_WINDOWS) {
      // Skip already scored windows
      if (scoredWindows.includes(windowDays)) continue;

      const windowEnd = addDays(mention.mentionDate, windowDays);

      // Skip if window completed before delisting (normal validation handles these)
      if (windowEnd <= endDate) {
        continue;
      }

      // Window extends past delisting - use delisting date as endpoint
      const outcomeDate = endDate;

      // Get final price (last traded before delisting)
      const finalPrice = await getPriceAt(ticker, outcomeDate, priceLookupDb);
      if (!finalPrice) continue;

      // Get SPY prices
      const spyAtMention = await getPriceAt('SPY', mention.mentionDate, priceLookupDb);
      const spyAtEnd = await getPriceAt('SPY', outcomeDate, priceLookupDb);
      if (!spyAtMention || !spyAtEnd) continue;

      const calc = calculateOutcome(
        mention.sentiment as 'bullish' | 'bearish',
        priceAtMention.price,
        finalPrice.price,
        spyAtMention.price,
        spyAtEnd.price,
        windowDays,
        null
      );

      await db.saveOutcomeV2({
        mentionId: mention.id!,
        windowDays,
        priceAtMention: priceAtMention.price,
        priceAtWindow: finalPrice.price,
        spyAtMention: spyAtMention.price,
        spyAtWindow: spyAtEnd.price,
        tickerReturn: calc.tickerReturn,
        spyReturn: calc.spyReturn,
        excessReturn: calc.excessReturn,
        hit: calc.hit,
        thresholdUsed: calc.thresholdUsed,
        status: 'delisted',
        mentionDate: mention.mentionDate,
        windowDate: outcomeDate,
        scoredAt: new Date().toISOString(),
      });
    }
  }
}
