import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchDailyPrices, fetchPriceRange, fetchPriceRangeOHLCV, fetchWithRetry } from '../../activities/tiingo.js';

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

  describe('fetchPriceRangeOHLCV', () => {
    it('fetches and parses full OHLCV data', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchPriceRangeOHLCV('AAPL', '2024-12-15', '2024-12-15');

      expect(prices).toHaveLength(1);
      expect(prices[0].ticker).toBe('AAPL');
      expect(prices[0].open).toBe(150.00);
      expect(prices[0].adjClose).toBe(151.25);
      expect(prices[0].volume).toBe(50000000);
      expect(prices[0].fetchedAt).toBeDefined();
    });

    it('handles missing optional fields with defaults', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          // divCash and splitFactor omitted
        },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchPriceRangeOHLCV('AAPL', '2024-12-15', '2024-12-15');

      expect(prices[0].divCash).toBe(0);
      expect(prices[0].splitFactor).toBe(1);
    });

    it('returns empty array on API error', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
      });

      const prices = await fetchPriceRangeOHLCV('INVALID', '2024-12-15', '2024-12-15');

      expect(prices).toHaveLength(0);
    });
  });

  describe('fetchWithRetry', () => {
    it('succeeds on first attempt', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => tiingoResponse,
      });

      const prices = await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(prices).toHaveLength(1);
    });

    it('retries on 429 rate limit and succeeds', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => tiingoResponse,
        });

      const prices = await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15', 3, 10);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(1);
    });

    it('retries on 5xx server errors and succeeds', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => tiingoResponse,
        });

      const prices = await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15', 3, 10);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(1);
    });

    it('retries on network error and succeeds', async () => {
      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          ok: true,
          json: async () => tiingoResponse,
        });

      const prices = await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15', 3, 10);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(1);
    });

    it('returns empty after max retries', async () => {
      mockFetch.mockRejectedValue(new Error('Persistent error'));

      const prices = await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15', 2, 10);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(prices).toHaveLength(0);
    });

    it('does not retry on 4xx errors (except 429)', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
      });

      const prices = await fetchWithRetry('INVALID', '2024-12-15', '2024-12-15', 3, 10);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(prices).toHaveLength(0);
    });

    it('logs retry attempts', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const tiingoResponse = [
        {
          date: '2024-12-15T00:00:00+00:00',
          open: 150.00,
          high: 152.50,
          low: 149.50,
          close: 151.25,
          volume: 50000000,
          adjOpen: 150.00,
          adjHigh: 152.50,
          adjLow: 149.50,
          adjClose: 151.25,
          adjVolume: 50000000,
          divCash: 0,
          splitFactor: 1,
        },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => tiingoResponse,
        });

      await fetchWithRetry('AAPL', '2024-12-15', '2024-12-15', 3, 10);

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Retry'),
        expect.anything()
      );

      consoleSpy.mockRestore();
    });
  });
});
