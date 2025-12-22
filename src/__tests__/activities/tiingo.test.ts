import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchDailyPrices, fetchPriceRange } from '../../activities/tiingo.js';

// Mock the config module
vi.mock('../../config/env.js', () => ({
  getConfig: vi.fn(() => ({
    tiingoApiKey: 'test-api-key',
    databasePath: './data/test.db',
    ollamaHost: 'http://localhost:11434',
    ollamaModel: 'mistral',
    temporalAddress: 'localhost:7233',
    temporalNamespace: 'default',
    temporalTaskQueue: 'alpha-queue',
    accuracyCheckDays: 14,
    accuracyThresholdPct: 2,
  })),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('tiingo activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('fetchDailyPrices', () => {
    it('fetches and parses daily prices for multiple tickers', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          close: 150.25,
          adjClose: 150.25,
        },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchDailyPrices(['AAPL', 'NVDA'], '2024-12-15');

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(2);
      expect(prices[0].ticker).toBe('AAPL');
      expect(prices[0].close).toBe(150.25);
    });

    it('handles API errors gracefully', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [{ date: '2024-12-15T00:00:00+00:00', close: 100 }],
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          statusText: 'Not Found',
        });

      const prices = await fetchDailyPrices(['AAPL', 'INVALID'], '2024-12-15');

      // Should return price for AAPL, skip INVALID
      expect(prices).toHaveLength(1);
      expect(prices[0].ticker).toBe('AAPL');
    });

    it('handles empty response', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => [],
      });

      const prices = await fetchDailyPrices(['AAPL'], '2024-12-15');

      expect(prices).toHaveLength(0);
    });
  });

  describe('fetchPriceRange', () => {
    it('fetches prices for a date range', async () => {
      const tiingoResponse = [
        { date: '2024-12-01T00:00:00+00:00', close: 145.00 },
        { date: '2024-12-02T00:00:00+00:00', close: 146.50 },
        { date: '2024-12-03T00:00:00+00:00', close: 148.00 },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchPriceRange('AAPL', '2024-12-01', '2024-12-03');

      expect(prices).toHaveLength(3);
      expect(prices[0].date).toBe('2024-12-01');
      expect(prices[2].close).toBe(148.00);
    });

    it('returns empty array on API error', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
      });

      const prices = await fetchPriceRange('AAPL', '2024-12-01', '2024-12-03');

      expect(prices).toHaveLength(0);
    });
  });
});
