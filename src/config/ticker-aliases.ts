/**
 * Ticker Aliases Map
 *
 * Maps historical ticker symbols to their current symbols.
 * Only includes rebrands/renames, NOT share class variants.
 *
 * Note: GOOG and GOOGL are intentionally kept separate:
 * - GOOG: Class C (no voting rights)
 * - GOOGL: Class A (voting rights)
 */
export const TICKER_ALIASES: Record<string, string> = {
  // Historical ticker changes
  FB: 'META',      // Facebook → Meta rebrand (2021)
  TWTR: 'X',       // Twitter → X rebrand (2023)
  // Add as discovered from unknown_tickers review
};

/**
 * Apply ticker alias mapping.
 *
 * @param ticker - The ticker to look up (case-insensitive)
 * @returns The canonical ticker symbol
 */
export function applyAlias(ticker: string): string {
  const upper = ticker.toUpperCase();
  return TICKER_ALIASES[upper] ?? upper;
}
