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
  const date = new Date(dateStr);
  date.setDate(date.getDate() + days);
  return date.toISOString().split('T')[0];
}
