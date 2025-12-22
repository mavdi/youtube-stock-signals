import { describe, it, expect } from 'vitest';
import {
  calculateAccuracyForWindow,
  calculateMentionsPerVideo,
  calculateSentimentRatio,
  calculateConfidenceAccuracyCorrelation,
  calculateAccuracyStdDev,
  pearsonCorrelation,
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
