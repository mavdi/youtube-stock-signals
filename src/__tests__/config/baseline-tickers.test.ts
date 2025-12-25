import { describe, it, expect } from 'vitest';
import { BASELINE_TICKERS, isBaselineTicker } from '../../config/baseline-tickers.js';

describe('baseline tickers', () => {
  it('includes SPY and QQQ', () => {
    expect(BASELINE_TICKERS).toContain('SPY');
    expect(BASELINE_TICKERS).toContain('QQQ');
  });

  it('does not include VXX (volatility handled separately)', () => {
    expect(BASELINE_TICKERS).not.toContain('VXX');
  });

  it('isBaselineTicker returns true for baseline tickers', () => {
    expect(isBaselineTicker('SPY')).toBe(true);
    expect(isBaselineTicker('QQQ')).toBe(true);
  });

  it('isBaselineTicker returns false for non-baseline tickers', () => {
    expect(isBaselineTicker('AAPL')).toBe(false);
    expect(isBaselineTicker('VXX')).toBe(false);
  });

  it('isBaselineTicker is case-insensitive', () => {
    expect(isBaselineTicker('spy')).toBe(true);
    expect(isBaselineTicker('Spy')).toBe(true);
  });
});
