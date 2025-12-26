// Constants calibrated from market data
const ANNUALIZED_VOL_BASELINE = 0.15; // ~15% long-term SPY vol
const SIGNIFICANCE_MULTIPLIER = 0.5; // Require half a standard deviation of alpha
const MIN_THRESHOLD = 0.002; // Floor at ~transaction cost
const TRADING_DAYS_PER_YEAR = 252;

/**
 * Calculate dynamic hit threshold based on volatility and holding period.
 *
 * Intuition: A "hit" should be excess return that exceeds what you'd expect
 * from random noise at this volatility level.
 *
 * @param windowDays - Holding period in days
 * @param spyRealizedVol - 20-day realized SPY volatility (annualized), null uses baseline
 * @returns Threshold as decimal (e.g., 0.02 = 2%)
 */
export function calculateHitThreshold(
  windowDays: number,
  spyRealizedVol: number | null
): number {
  // Use baseline if vol unavailable
  const vol = spyRealizedVol ?? ANNUALIZED_VOL_BASELINE;

  // Expected move scales with sqrt(time)
  // Daily vol = annual vol / sqrt(252)
  const dailyVol = vol / Math.sqrt(TRADING_DAYS_PER_YEAR);
  const windowVol = dailyVol * Math.sqrt(windowDays);

  // Threshold = fraction of expected move
  const threshold = SIGNIFICANCE_MULTIPLIER * windowVol;

  // Floor at transaction cost estimate
  return Math.max(threshold, MIN_THRESHOLD);
}

export interface OutcomeCalculation {
  tickerReturn: number;
  spyReturn: number;
  excessReturn: number;
  hit: boolean;
  thresholdUsed: number;
}

/**
 * Calculate outcome for a prediction.
 *
 * @param sentiment - 'bullish' or 'bearish'
 * @param priceAtMention - Ticker price at mention date
 * @param priceAtWindow - Ticker price at window end
 * @param spyAtMention - SPY price at mention date
 * @param spyAtWindow - SPY price at window end
 * @param windowDays - Holding period
 * @param spyRealizedVol - Current volatility (null uses baseline)
 */
export function calculateOutcome(
  sentiment: 'bullish' | 'bearish',
  priceAtMention: number,
  priceAtWindow: number,
  spyAtMention: number,
  spyAtWindow: number,
  windowDays: number,
  spyRealizedVol: number | null
): OutcomeCalculation {
  // Guard against division by zero
  if (priceAtMention === 0 || spyAtMention === 0) {
    return {
      tickerReturn: 0,
      spyReturn: 0,
      excessReturn: 0,
      hit: false,
      thresholdUsed: 0,
    };
  }

  const tickerReturn = (priceAtWindow - priceAtMention) / priceAtMention;
  const spyReturn = (spyAtWindow - spyAtMention) / spyAtMention;
  const excessReturn = tickerReturn - spyReturn;

  // Dynamic threshold based on volatility and window
  const threshold = calculateHitThreshold(windowDays, spyRealizedVol);

  let hit: boolean;
  if (sentiment === 'bullish') {
    // Bullish hit = beat market by threshold amount
    hit = excessReturn >= threshold;
  } else {
    // Bearish hit = underperform market by threshold amount
    hit = excessReturn <= -threshold;
  }

  return { tickerReturn, spyReturn, excessReturn, hit, thresholdUsed: threshold };
}
