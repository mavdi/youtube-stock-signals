import { describe, it, expect } from 'vitest';
import {
  calculateSmoothedAccuracy,
  calculateVelocityMetrics,
  calculateAccuracyTrend,
  calculateWeightedConfidence,
  type MentionWithChannelAccuracy
} from '../../lib/aggregations.js';

describe('calculateSmoothedAccuracy', () => {
  const POPULATION_MEAN = 0.5;

  describe('shrinkage behavior', () => {
    it('should shrink small samples toward prior', () => {
      // 3 hits out of 5 = 60% raw, but n=5 is small
      const result = calculateSmoothedAccuracy(3, 5, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.533, 2); // Pulled toward 50%
      expect(result.confidence).toBeCloseTo(0.333, 2);
      expect(result.sampleSize).toBe(5);
    });

    it('should preserve large samples almost unchanged', () => {
      // 60 hits out of 100 = 60% raw, high confidence
      const result = calculateSmoothedAccuracy(60, 100, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.591, 2); // Barely moved
      expect(result.confidence).toBeCloseTo(0.909, 2);
    });

    it('should return prior for zero samples', () => {
      const result = calculateSmoothedAccuracy(0, 0, POPULATION_MEAN);

      expect(result.raw).toBeNull();
      expect(result.smoothed).toBe(POPULATION_MEAN);
      expect(result.confidence).toBe(0);
      expect(result.sampleSize).toBe(0);
    });
  });

  describe('extreme values', () => {
    it('should handle perfect accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(5, 5, 0.5);

      expect(result.raw).toBe(1.0);
      expect(result.smoothed).toBeCloseTo(0.667, 2);
    });

    it('should handle zero accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(0, 5, 0.5);

      expect(result.raw).toBe(0.0);
      expect(result.smoothed).toBeCloseTo(0.333, 2);
    });
  });

  describe('confidence scaling', () => {
    it('should scale confidence with sample size', () => {
      const n5 = calculateSmoothedAccuracy(3, 5, 0.5);
      const n20 = calculateSmoothedAccuracy(12, 20, 0.5);
      const n100 = calculateSmoothedAccuracy(60, 100, 0.5);

      expect(n5.confidence).toBeCloseTo(0.333, 2);
      expect(n20.confidence).toBeCloseTo(0.667, 2);
      expect(n100.confidence).toBeCloseTo(0.909, 2);
    });
  });
});

describe('calculateVelocityMetrics', () => {
  it('should calculate videos per day for 7d and 30d', () => {
    const result = calculateVelocityMetrics(7, 14);

    expect(result.videosPerDay7d).toBeCloseTo(1.0, 2);    // 7/7
    expect(result.videosPerDay30d).toBeCloseTo(0.467, 2); // 14/30
  });

  it('should calculate velocity trend as ratio of recent to longer-term', () => {
    // 7 videos in 7 days (1/day), 14 in 30 days (0.467/day)
    // Trend = 1 / 0.467 = 2.14 (accelerating)
    const result = calculateVelocityMetrics(7, 14);

    expect(result.velocityTrend).toBeCloseTo(2.14, 1);
  });

  it('should return null velocity trend when no 30d videos', () => {
    const result = calculateVelocityMetrics(3, 0);

    expect(result.videosPerDay7d).toBeCloseTo(0.429, 2);
    expect(result.videosPerDay30d).toBe(0);
    expect(result.velocityTrend).toBeNull();
  });

  it('should handle zero videos', () => {
    const result = calculateVelocityMetrics(0, 0);

    expect(result.videosPerDay7d).toBe(0);
    expect(result.videosPerDay30d).toBe(0);
    expect(result.velocityTrend).toBeNull();
  });
});

describe('calculateAccuracyTrend', () => {
  it('should calculate positive trend when improving', () => {
    // 80% at 30d, 60% at 90d = +20 percentage points improvement
    const trend = calculateAccuracyTrend(0.8, 0.6);
    expect(trend).toBeCloseTo(0.2, 2);
  });

  it('should calculate negative trend when declining', () => {
    // 50% at 30d, 70% at 90d = -20 percentage points decline
    const trend = calculateAccuracyTrend(0.5, 0.7);
    expect(trend).toBeCloseTo(-0.2, 2);
  });

  it('should return null when accuracy_30d is null', () => {
    const trend = calculateAccuracyTrend(null, 0.6);
    expect(trend).toBeNull();
  });

  it('should return null when accuracy_90d is null', () => {
    const trend = calculateAccuracyTrend(0.7, null);
    expect(trend).toBeNull();
  });

  it('should return null when both are null', () => {
    const trend = calculateAccuracyTrend(null, null);
    expect(trend).toBeNull();
  });
});

describe('calculateWeightedConfidence', () => {
  it('should weight by smoothed accuracy and confidence', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.8, confidence: 0.9, raw: 0.8, sampleSize: 50 }
      },
      {
        confidence: 0.7,
        channelAccuracy: { smoothed: 0.5, confidence: 0.3, raw: 0.6, sampleSize: 5 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // Weight1 = 0.8 × 0.9 = 0.72
    // Weight2 = 0.5 × 0.3 = 0.15
    // Weighted = (0.9 × 0.72 + 0.7 × 0.15) / (0.72 + 0.15) = 0.865
    expect(weighted).toBeCloseTo(0.865, 2);
  });

  it('should ignore zero-confidence channels', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.7, confidence: 0.8, raw: 0.7, sampleSize: 40 }
      },
      {
        confidence: 0.95,
        channelAccuracy: { smoothed: 0.5, confidence: 0, raw: null, sampleSize: 0 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // Second mention has zero weight
    expect(weighted).toBeCloseTo(0.9, 2);
  });

  it('should return null for empty mentions', () => {
    const weighted = calculateWeightedConfidence([]);
    expect(weighted).toBeNull();
  });

  it('should return null when all channels have zero confidence', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.5, confidence: 0, raw: null, sampleSize: 0 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);
    expect(weighted).toBeNull();
  });
});
