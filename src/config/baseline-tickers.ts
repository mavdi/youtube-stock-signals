// Baseline tickers for market comparison
// Note: VXX removed - volatility calculation handled separately in E5.6
// using SPY realized volatility, not VXX price tracking.

export const BASELINE_TICKERS = ['SPY', 'QQQ'] as const;

export type BaselineTicker = (typeof BASELINE_TICKERS)[number];

export function isBaselineTicker(ticker: string): boolean {
  return BASELINE_TICKERS.includes(ticker.toUpperCase() as BaselineTicker);
}
