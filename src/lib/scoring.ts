export interface ScoringInput {
  sentiment: 'bullish' | 'bearish';
  priceAtVideo: number;
  priceAtCheck: number;
  thresholdPct: number;
}

export interface ScoringResult {
  pctChange: number;
  correct: boolean;
}

export function calculateAccuracy(input: ScoringInput): ScoringResult {
  const { sentiment, priceAtVideo, priceAtCheck, thresholdPct } = input;

  // Handle edge case of zero price
  if (priceAtVideo === 0) {
    return {
      pctChange: 0,
      correct: false,
    };
  }

  const pctChange = ((priceAtCheck - priceAtVideo) / priceAtVideo) * 100;

  let correct = false;

  if (sentiment === 'bullish') {
    // Bullish is correct if price rose by at least threshold
    correct = pctChange >= thresholdPct;
  } else {
    // Bearish is correct if price fell by at least threshold
    correct = pctChange <= -thresholdPct;
  }

  return {
    pctChange,
    correct,
  };
}

export function addDays(dateStr: string, days: number): string {
  // Parse as UTC to avoid timezone issues
  const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  // Add days using milliseconds (more reliable than setDate)
  const msPerDay = 24 * 60 * 60 * 1000;
  const newDate = new Date(date.getTime() + days * msPerDay);

  // Format back to YYYY-MM-DD
  return newDate.toISOString().split('T')[0];
}

/**
 * Find the nearest trading day (weekdays only).
 * If date is Saturday, returns Friday. If Sunday, returns Friday.
 * Does not handle market holidays (would require holiday calendar).
 */
export function findNearestTradingDay(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = date.getUTCDay();

  if (dayOfWeek === 0) {
    // Sunday -> Friday (subtract 2 days)
    return addDays(dateStr, -2);
  } else if (dayOfWeek === 6) {
    // Saturday -> Friday (subtract 1 day)
    return addDays(dateStr, -1);
  }

  return dateStr;
}
