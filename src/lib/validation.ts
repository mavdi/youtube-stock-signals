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
