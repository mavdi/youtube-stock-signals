import { describe, it, expect } from 'vitest';
import { calculateHitThreshold, calculateOutcome } from '../../lib/validation.js';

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

describe('calculateOutcome', () => {
  const defaultVol = 0.15;

  describe('bullish predictions', () => {
    it('hits when excess return exceeds threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100, // priceAtMention
        110, // priceAtWindow (+10%)
        100, // spyAtMention
        103, // spyAtWindow (+3%)
        30,
        defaultVol
      );

      expect(result.tickerReturn).toBeCloseTo(0.10, 4);
      expect(result.spyReturn).toBeCloseTo(0.03, 4);
      expect(result.excessReturn).toBeCloseTo(0.07, 4);
      expect(result.hit).toBe(true);
    });

    it('misses when excess return below threshold', () => {
      const result = calculateOutcome(
        'bullish',
        100, 102, // +2%
        100, 101, // +1%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(0.01, 4);
      expect(result.hit).toBe(false); // +1% < ~2.6% threshold
    });

    it('misses when stock underperforms', () => {
      const result = calculateOutcome(
        'bullish',
        100, 95, // -5%
        100, 103, // +3%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(-0.08, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('bearish predictions', () => {
    it('hits when stock underperforms by threshold', () => {
      const result = calculateOutcome(
        'bearish',
        100, 90, // -10%
        100, 103, // +3%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(-0.13, 4);
      expect(result.hit).toBe(true);
    });

    it('misses when stock outperforms', () => {
      const result = calculateOutcome(
        'bearish',
        100, 110, // +10%
        100, 105, // +5%
        30,
        defaultVol
      );

      expect(result.excessReturn).toBeCloseTo(0.05, 4);
      expect(result.hit).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('handles zero price at mention', () => {
      const result = calculateOutcome('bullish', 0, 100, 100, 105, 30, 0.15);

      expect(result.tickerReturn).toBe(0);
      expect(result.hit).toBe(false);
    });

    it('handles zero SPY at mention', () => {
      const result = calculateOutcome('bullish', 100, 110, 0, 105, 30, 0.15);

      expect(result.spyReturn).toBe(0);
      expect(result.hit).toBe(false);
    });

    it('stores threshold used for audit', () => {
      const result = calculateOutcome('bullish', 100, 110, 100, 103, 30, 0.20);

      expect(result.thresholdUsed).toBeGreaterThan(0);
      expect(result.thresholdUsed).not.toEqual(0.02); // Not static
    });
  });
});
