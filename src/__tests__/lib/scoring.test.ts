import { describe, it, expect } from 'vitest';
import { calculateAccuracy, addDays, findNearestTradingDay, type ScoringInput } from '../../lib/scoring.js';

describe('scoring logic', () => {
  it('marks bullish call as correct when price rises above threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 103, // +3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
    expect(result.pctChange).toBeCloseTo(3.0);
  });

  it('marks bullish call as incorrect when price falls', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 97, // -3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
    expect(result.pctChange).toBeCloseTo(-3.0);
  });

  it('marks bullish call as incorrect when rise is below threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 101, // +1%, below 2% threshold
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
  });

  it('marks bearish call as correct when price falls above threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bearish',
      priceAtVideo: 100,
      priceAtCheck: 97, // -3%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
    expect(result.pctChange).toBeCloseTo(-3.0);
  });

  it('marks bearish call as incorrect when price rises', () => {
    const input: ScoringInput = {
      sentiment: 'bearish',
      priceAtVideo: 100,
      priceAtCheck: 105, // +5%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
  });

  it('handles edge case of exactly threshold', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 100,
      priceAtCheck: 102, // exactly 2%
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(true);
  });

  it('handles zero price at video (edge case)', () => {
    const input: ScoringInput = {
      sentiment: 'bullish',
      priceAtVideo: 0,
      priceAtCheck: 100,
      thresholdPct: 2,
    };

    const result = calculateAccuracy(input);

    expect(result.correct).toBe(false);
    expect(result.pctChange).toBe(0);
  });
});

describe('addDays', () => {
  it('handles month boundary correctly (Jan 31 + 14)', () => {
    const result = addDays('2024-01-31', 14);
    expect(result).toBe('2024-02-14');
  });

  it('handles leap year correctly (Feb 28 + 1)', () => {
    const result = addDays('2024-02-28', 1);
    expect(result).toBe('2024-02-29');
  });

  it('handles non-leap year correctly (Feb 28 + 1)', () => {
    const result = addDays('2023-02-28', 1);
    expect(result).toBe('2023-03-01');
  });

  it('handles year boundary correctly (Dec 31 + 1)', () => {
    const result = addDays('2024-12-31', 1);
    expect(result).toBe('2025-01-01');
  });

  it('handles negative days correctly', () => {
    const result = addDays('2024-01-05', -5);
    expect(result).toBe('2023-12-31');
  });

  it('handles ISO datetime strings correctly', () => {
    const result = addDays('2024-01-31T12:00:00.000Z', 14);
    expect(result).toBe('2024-02-14');
  });
});

describe('findNearestTradingDay', () => {
  it('returns Friday for Saturday', () => {
    // December 21, 2024 is a Saturday
    const result = findNearestTradingDay('2024-12-21');
    expect(result).toBe('2024-12-20');
  });

  it('returns Friday for Sunday', () => {
    // December 22, 2024 is a Sunday
    const result = findNearestTradingDay('2024-12-22');
    expect(result).toBe('2024-12-20');
  });

  it('returns same date for Friday', () => {
    // December 20, 2024 is a Friday
    const result = findNearestTradingDay('2024-12-20');
    expect(result).toBe('2024-12-20');
  });

  it('returns same date for weekday (Monday)', () => {
    // December 23, 2024 is a Monday
    const result = findNearestTradingDay('2024-12-23');
    expect(result).toBe('2024-12-23');
  });

  it('returns same date for weekday (Wednesday)', () => {
    // January 1, 2025 is a Wednesday
    const result = findNearestTradingDay('2025-01-01');
    expect(result).toBe('2025-01-01');
  });
});
