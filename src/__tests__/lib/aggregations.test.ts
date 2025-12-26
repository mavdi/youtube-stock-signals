import { describe, it, expect } from 'vitest';
import { calculateSmoothedAccuracy } from '../../lib/aggregations.js';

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
