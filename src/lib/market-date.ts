/**
 * Normalize a video published date to market date format (YYYY-MM-DD).
 *
 * For MVP, we use the calendar date from the timestamp.
 * Future enhancement: consider after-market-close → next trading day.
 *
 * @param publishedAt - ISO timestamp or date string from YouTube
 * @returns Date in YYYY-MM-DD format
 * @throws Error if date format is invalid
 */
export function normalizeToMarketDate(publishedAt: string): string {
  if (!publishedAt || publishedAt.length === 0) {
    throw new Error('Invalid date format: empty string');
  }

  // Handle YouTube's compact format: "20240615"
  if (/^\d{8}$/.test(publishedAt)) {
    return `${publishedAt.slice(0, 4)}-${publishedAt.slice(4, 6)}-${publishedAt.slice(6, 8)}`;
  }

  // Handle ISO format or date-only
  const date = new Date(publishedAt);
  if (isNaN(date.getTime())) {
    throw new Error(`Invalid date format: ${publishedAt}`);
  }

  return date.toISOString().split('T')[0];
}
