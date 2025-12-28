import { describe, it, expect } from 'vitest';
import {
  calculateAccuracyForWindow,
  calculateMentionsPerVideo,
  calculateSentimentRatio,
  calculateConfidenceAccuracyCorrelation,
  calculateAccuracyStdDev,
  pearsonCorrelation,
  getTemporalFeatures,
  calculateDailyReturns,
  standardDeviation,
  type MentionWithOutcome,
} from '../../lib/features.js';

describe('feature calculations', () => {
  describe('calculateAccuracyForWindow', () => {
    it('calculates accuracy from scored mentions', () => {
      const mentions: MentionWithOutcome[] = [
        { correct: true },
        { correct: true },
        { correct: false },
        { correct: true },
      ] as any;

      const accuracy = calculateAccuracyForWindow(mentions);

      expect(accuracy).toBeCloseTo(0.75); // 3/4 = 75%
    });

    it('returns null for empty array', () => {
      const accuracy = calculateAccuracyForWindow([]);
      expect(accuracy).toBeNull();
    });

    it('returns null when no scored mentions', () => {
      const mentions: MentionWithOutcome[] = [
        { correct: null },
        { correct: null },
      ] as any;

      const accuracy = calculateAccuracyForWindow(mentions);
      expect(accuracy).toBeNull();
    });
  });

  describe('calculateMentionsPerVideo', () => {
    it('calculates average mentions per video', () => {
      const avg = calculateMentionsPerVideo(14, 4);

      expect(avg).toBeCloseTo(3.5);
    });

    it('returns null when no videos', () => {
      const avg = calculateMentionsPerVideo(0, 0);
      expect(avg).toBeNull();
    });
  });

  describe('calculateSentimentRatio', () => {
    it('calculates ratio of bullish to total mentions', () => {
      const mentions = [
        { sentiment: 'bullish' },
        { sentiment: 'bullish' },
        { sentiment: 'bearish' },
        { sentiment: 'bullish' },
      ] as any;

      const ratio = calculateSentimentRatio(mentions);

      expect(ratio).toBeCloseTo(0.75); // 3/4 bullish
    });

    it('returns null for empty array', () => {
      const ratio = calculateSentimentRatio([]);
      expect(ratio).toBeNull();
    });
  });

  describe('calculateConfidenceAccuracyCorrelation', () => {
    it('calculates positive correlation', () => {
      // High confidence -> correct, low confidence -> incorrect
      const mentions: MentionWithOutcome[] = [
        { confidence: 0.9, correct: true },
        { confidence: 0.8, correct: true },
        { confidence: 0.3, correct: false },
        { confidence: 0.2, correct: false },
      ] as any;

      const corr = calculateConfidenceAccuracyCorrelation(mentions);

      expect(corr).toBeGreaterThan(0.5); // Strong positive correlation
    });

    it('returns null with insufficient data', () => {
      const mentions: MentionWithOutcome[] = [
        { confidence: 0.9, correct: true },
      ] as any;

      const corr = calculateConfidenceAccuracyCorrelation(mentions);
      expect(corr).toBeNull();
    });
  });

  describe('calculateAccuracyStdDev', () => {
    it('calculates standard deviation of rolling accuracy', () => {
      // Daily accuracies: 0.5, 0.6, 0.7, 0.8, 0.9 (mean = 0.7)
      const dailyAccuracies = [0.5, 0.6, 0.7, 0.8, 0.9];

      const stddev = calculateAccuracyStdDev(dailyAccuracies);

      // Variance = ((0.2)^2 + (0.1)^2 + 0 + (0.1)^2 + (0.2)^2) / 5 = 0.02
      // StdDev = sqrt(0.02) ≈ 0.141
      expect(stddev).toBeCloseTo(0.141, 2);
    });

    it('returns null with insufficient data', () => {
      const stddev = calculateAccuracyStdDev([0.5]);
      expect(stddev).toBeNull();
    });
  });

  describe('pearsonCorrelation', () => {
    it('returns 0 for arrays with zero variance (all values identical)', () => {
      const result = pearsonCorrelation([1, 1, 1, 1], [2, 2, 2, 2]);
      expect(result).toBe(0);
    });

    it('returns 1 for perfect positive correlation', () => {
      const result = pearsonCorrelation([1, 2, 3], [1, 2, 3]);
      expect(result).toBeCloseTo(1, 5);
    });

    it('returns -1 for perfect negative correlation', () => {
      const result = pearsonCorrelation([1, 2, 3], [3, 2, 1]);
      expect(result).toBeCloseTo(-1, 5);
    });

    it('returns 0 for empty arrays', () => {
      const result = pearsonCorrelation([], []);
      expect(result).toBe(0);
    });

    it('returns 0 for arrays of different lengths', () => {
      const result = pearsonCorrelation([1, 2, 3], [1, 2]);
      expect(result).toBe(0);
    });
  });

  describe('division by zero guards', () => {
    it('calculateAccuracyForWindow handles empty arrays', () => {
      const result = calculateAccuracyForWindow([]);
      expect(result).toBeNull();
    });

    it('calculateAccuracyForWindow handles all unscored mentions', () => {
      const mentions: MentionWithOutcome[] = [
        { correct: null } as any,
      ];
      const result = calculateAccuracyForWindow(mentions);
      expect(result).toBeNull();
    });

    it('calculateMentionsPerVideo handles zero videos', () => {
      const result = calculateMentionsPerVideo(10, 0);
      expect(result).toBeNull();
    });

    it('calculateSentimentRatio handles empty array', () => {
      const result = calculateSentimentRatio([]);
      expect(result).toBeNull();
    });

    it('calculateAccuracyStdDev handles empty array', () => {
      const result = calculateAccuracyStdDev([]);
      expect(result).toBeNull();
    });

    it('calculateAccuracyStdDev handles single element', () => {
      const result = calculateAccuracyStdDev([0.5]);
      expect(result).toBeNull();
    });
  });
});

describe('getTemporalFeatures', () => {
  it('should calculate day of week correctly (Sunday = 0)', () => {
    // 2024-06-16 is a Sunday
    const features = getTemporalFeatures('2024-06-16');
    expect(features.dayOfWeek).toBe(0);
  });

  it('should detect Monday', () => {
    // 2024-06-17 is a Monday
    const features = getTemporalFeatures('2024-06-17');
    expect(features.dayOfWeek).toBe(1);
    expect(features.isMonday).toBe(true);
    expect(features.isFriday).toBe(false);
  });

  it('should detect Friday', () => {
    // 2024-06-14 is a Friday
    const features = getTemporalFeatures('2024-06-14');
    expect(features.dayOfWeek).toBe(5);
    expect(features.isMonday).toBe(false);
    expect(features.isFriday).toBe(true);
  });

  it('should calculate day of month', () => {
    const features = getTemporalFeatures('2024-06-15');
    expect(features.dayOfMonth).toBe(15);
  });

  it('should detect month start (first 3 days)', () => {
    expect(getTemporalFeatures('2024-06-01').isMonthStart).toBe(true);
    expect(getTemporalFeatures('2024-06-03').isMonthStart).toBe(true);
    expect(getTemporalFeatures('2024-06-04').isMonthStart).toBe(false);
  });

  it('should detect month end (last 3 days)', () => {
    // June has 30 days
    expect(getTemporalFeatures('2024-06-28').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-06-30').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-06-27').isMonthEnd).toBe(false);
  });

  it('should handle month end for 31-day months', () => {
    // July has 31 days
    expect(getTemporalFeatures('2024-07-29').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-07-31').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-07-28').isMonthEnd).toBe(false);
  });

  it('should handle February in leap year', () => {
    // 2024 is a leap year, Feb has 29 days
    expect(getTemporalFeatures('2024-02-27').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-02-29').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2024-02-26').isMonthEnd).toBe(false);
  });

  it('should handle February in non-leap year', () => {
    // 2023 is not a leap year, Feb has 28 days
    expect(getTemporalFeatures('2023-02-26').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2023-02-28').isMonthEnd).toBe(true);
    expect(getTemporalFeatures('2023-02-25').isMonthEnd).toBe(false);
  });
});

describe('calculateDailyReturns', () => {
  it('should calculate returns from price array', () => {
    const prices = [100, 102, 101, 105];
    const returns = calculateDailyReturns(prices);

    expect(returns).toHaveLength(3);
    expect(returns[0]).toBeCloseTo(0.02, 4);    // (102-100)/100
    expect(returns[1]).toBeCloseTo(-0.0098, 4); // (101-102)/102
    expect(returns[2]).toBeCloseTo(0.0396, 4);  // (105-101)/101
  });

  it('should return empty array for single price', () => {
    expect(calculateDailyReturns([100])).toEqual([]);
  });

  it('should return empty array for empty input', () => {
    expect(calculateDailyReturns([])).toEqual([]);
  });
});

describe('standardDeviation', () => {
  it('should calculate sample standard deviation', () => {
    // Values: 2, 4, 4, 4, 5, 5, 7, 9
    // Mean: 5, Sum of squared diffs: 32, Sample variance (n-1): 32/7 = 4.571
    // Sample StdDev: sqrt(4.571) = 2.138
    const values = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(standardDeviation(values)).toBeCloseTo(2.138, 2);
  });

  it('should return 0 for single value', () => {
    expect(standardDeviation([5])).toBe(0);
  });

  it('should return 0 for empty array', () => {
    expect(standardDeviation([])).toBe(0);
  });

  it('should return 0 for identical values', () => {
    expect(standardDeviation([5, 5, 5, 5])).toBe(0);
  });
});
