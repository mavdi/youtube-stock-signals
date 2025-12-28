import type { Mention } from './schema.js';

export interface MentionWithOutcome extends Mention {
  correct: boolean | null;
  confidence: number;
  sentiment: 'bullish' | 'bearish';
}

export function calculateAccuracyForWindow(
  mentions: MentionWithOutcome[]
): number | null {
  const scored = mentions.filter((m) => m.correct !== null);
  if (scored.length === 0) return null;

  const correct = scored.filter((m) => m.correct === true).length;
  return correct / scored.length;
}

export function calculateMentionsPerVideo(
  totalMentions: number,
  totalVideos: number
): number | null {
  if (totalVideos === 0) return null;
  return totalMentions / totalVideos;
}

export function calculateSentimentRatio(
  mentions: { sentiment: string }[]
): number | null {
  if (mentions.length === 0) return null;

  const bullish = mentions.filter((m) => m.sentiment === 'bullish').length;
  return bullish / mentions.length;
}

export function calculateConfidenceAccuracyCorrelation(
  mentions: MentionWithOutcome[]
): number | null {
  const scored = mentions.filter((m) => m.correct !== null);
  if (scored.length < 3) return null; // Need at least 3 data points

  const confidences = scored.map((m) => m.confidence);
  const outcomes = scored.map((m) => (m.correct ? 1 : 0));

  const correlation = pearsonCorrelation(confidences, outcomes);
  return correlation === 0 && scored.length < 3 ? null : correlation;
}

export function calculateAccuracyStdDev(
  dailyAccuracies: number[]
): number | null {
  if (dailyAccuracies.length < 2) return null;

  const mean = dailyAccuracies.reduce((a, b) => a + b, 0) / dailyAccuracies.length;
  const squaredDiffs = dailyAccuracies.map((x) => Math.pow(x - mean, 2));
  const variance = squaredDiffs.reduce((a, b) => a + b, 0) / dailyAccuracies.length;

  return Math.sqrt(variance);
}

export function pearsonCorrelation(x: number[], y: number[]): number {
  if (x.length !== y.length || x.length === 0) {
    return 0;
  }

  const n = x.length;
  const sumX = x.reduce((a, b) => a + b, 0);
  const sumY = y.reduce((a, b) => a + b, 0);
  const sumXY = x.reduce((acc, xi, i) => acc + xi * y[i], 0);
  const sumX2 = x.reduce((acc, xi) => acc + xi * xi, 0);
  const sumY2 = y.reduce((acc, yi) => acc + yi * yi, 0);

  const numerator = n * sumXY - sumX * sumY;
  const denominator = Math.sqrt(
    (n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY)
  );

  // Handle zero variance (all values identical)
  if (denominator === 0) {
    return 0;
  }

  return numerator / denominator;
}

export function countUniqueValues<T>(arr: T[], key: keyof T): number {
  const unique = new Set(arr.map((item) => item[key]));
  return unique.size;
}

export interface TemporalFeatures {
  dayOfWeek: number;       // 0=Sunday, 6=Saturday
  isMonday: boolean;
  isFriday: boolean;
  dayOfMonth: number;      // 1-31
  isMonthEnd: boolean;     // Last 3 days of month
  isMonthStart: boolean;   // First 3 days of month
}

/**
 * Calculate temporal features for a given date.
 * Uses UTC to avoid timezone issues.
 */
export function getTemporalFeatures(mentionDate: string): TemporalFeatures {
  const date = new Date(mentionDate + 'T12:00:00Z');
  const dayOfWeek = date.getUTCDay();
  const dayOfMonth = date.getUTCDate();

  // Get last day of month
  const lastDayOfMonth = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
  ).getUTCDate();

  return {
    dayOfWeek,
    isMonday: dayOfWeek === 1,
    isFriday: dayOfWeek === 5,
    dayOfMonth,
    isMonthEnd: dayOfMonth > lastDayOfMonth - 3,
    isMonthStart: dayOfMonth <= 3,
  };
}

/**
 * Calculate daily returns from an array of prices.
 * Returns (price[i] - price[i-1]) / price[i-1] for each consecutive pair.
 */
export function calculateDailyReturns(prices: number[]): number[] {
  if (prices.length < 2) return [];

  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const ret = (prices[i] - prices[i - 1]) / prices[i - 1];
    returns.push(ret);
  }
  return returns;
}

/**
 * Calculate sample standard deviation.
 * Uses n-1 denominator (Bessel's correction).
 */
export function standardDeviation(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;

  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (n - 1);
  return Math.sqrt(variance);
}
