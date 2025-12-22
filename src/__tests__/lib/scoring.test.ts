import { describe, it, expect } from 'vitest';
import { calculateAccuracy, type ScoringInput } from '../../lib/scoring.js';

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
