import { describe, it, expect } from 'vitest';
import { calculateHitThreshold } from '../../lib/validation.js';

describe('calculateHitThreshold', () => {
  describe('window scaling', () => {
    it('scales threshold with sqrt(time)', () => {
      const vol = 0.15; // 15% annualized

      const threshold7d = calculateHitThreshold(7, vol);
      const threshold30d = calculateHitThreshold(30, vol);

      // Threshold should scale with sqrt(window)
      const expectedRatio = Math.sqrt(30) / Math.sqrt(7);
      expect(threshold30d / threshold7d).toBeCloseTo(expectedRatio, 2);
    });

    it('produces expected thresholds at baseline vol', () => {
      const vol = 0.15;

      expect(calculateHitThreshold(7, vol)).toBeCloseTo(0.0125, 3);
      expect(calculateHitThreshold(30, vol)).toBeCloseTo(0.0259, 3);
      expect(calculateHitThreshold(90, vol)).toBeCloseTo(0.0448, 3);
      expect(calculateHitThreshold(180, vol)).toBeCloseTo(0.0634, 3);
    });
  });

  describe('volatility scaling', () => {
    it('scales threshold with volatility', () => {
      const lowVol = calculateHitThreshold(30, 0.10);
      const highVol = calculateHitThreshold(30, 0.30);

      expect(highVol / lowVol).toBeCloseTo(3.0, 1);
    });

    it('uses baseline when vol is null', () => {
      const withNull = calculateHitThreshold(30, null);
      const withBaseline = calculateHitThreshold(30, 0.15);

      expect(withNull).toBeCloseTo(withBaseline, 4);
    });
  });

  describe('minimum threshold', () => {
    it('enforces floor at MIN_THRESHOLD', () => {
      const veryLowVol = calculateHitThreshold(1, 0.01);
      expect(veryLowVol).toBeGreaterThanOrEqual(0.002);
    });
  });
});
