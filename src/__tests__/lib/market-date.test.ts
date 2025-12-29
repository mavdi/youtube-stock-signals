import { describe, it, expect } from 'vitest';
import { normalizeToMarketDate } from '../../lib/market-date.js';

describe('normalizeToMarketDate', () => {
  it('should extract date from ISO timestamp', () => {
    const result = normalizeToMarketDate('2024-06-15T14:30:00Z');
    expect(result).toBe('2024-06-15');
  });

  it('should handle date-only input', () => {
    const result = normalizeToMarketDate('2024-06-15');
    expect(result).toBe('2024-06-15');
  });

  it('should handle various ISO formats', () => {
    expect(normalizeToMarketDate('2024-06-15T00:00:00.000Z')).toBe('2024-06-15');
    expect(normalizeToMarketDate('2024-06-15T23:59:59Z')).toBe('2024-06-15');
  });

  it('should handle YouTube published_at compact format', () => {
    // YouTube sometimes returns: "20240615"
    expect(normalizeToMarketDate('20240615')).toBe('2024-06-15');
  });

  it('should throw on invalid date format', () => {
    expect(() => normalizeToMarketDate('invalid')).toThrow();
    expect(() => normalizeToMarketDate('')).toThrow();
  });
});
