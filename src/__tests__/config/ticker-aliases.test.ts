import { describe, it, expect } from 'vitest';
import { TICKER_ALIASES, applyAlias } from '../../config/ticker-aliases.js';

describe('ticker-aliases', () => {
  describe('TICKER_ALIASES', () => {
    it('should map FB to META', () => {
      expect(TICKER_ALIASES['FB']).toBe('META');
    });

    it('should map TWTR to X', () => {
      expect(TICKER_ALIASES['TWTR']).toBe('X');
    });

    it('should NOT map GOOGL to GOOG (different share classes)', () => {
      expect(TICKER_ALIASES['GOOGL']).toBeUndefined();
    });
  });

  describe('applyAlias', () => {
    it('should return mapped ticker for known alias', () => {
      expect(applyAlias('FB')).toBe('META');
    });

    it('should return original ticker if no alias exists', () => {
      expect(applyAlias('AAPL')).toBe('AAPL');
    });

    it('should handle lowercase input', () => {
      expect(applyAlias('fb')).toBe('META');
    });

    it('should handle TWTR alias', () => {
      expect(applyAlias('TWTR')).toBe('X');
      expect(applyAlias('twtr')).toBe('X');
    });
  });
});
