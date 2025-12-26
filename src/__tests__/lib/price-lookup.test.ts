import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getPriceAt, getPricesAtWindows, getValidatableWindows, getPricesWithBaseline } from '../../lib/price-lookup.js';

const mockDb = {
  getPrice: vi.fn(),
  getClosestPrice: vi.fn(),
};

describe('price lookup API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getPriceAt', () => {
    it('returns exact date price when available', async () => {
      mockDb.getPrice.mockResolvedValue({
        ticker: 'AAPL',
        date: '2024-12-15',
        adjClose: 150.25,
      });

      const result = await getPriceAt('AAPL', '2024-12-15', mockDb as any);

      expect(result).not.toBeNull();
      expect(result?.price).toBe(150.25);
      expect(result?.actualDate).toBe('2024-12-15');
    });

    it('falls back to closest price for weekend', async () => {
      mockDb.getPrice.mockResolvedValue(null);
      mockDb.getClosestPrice.mockResolvedValue({
        ticker: 'AAPL',
        date: '2024-12-13', // Friday
        adjClose: 149.00,
      });

      const result = await getPriceAt('AAPL', '2024-12-14', mockDb as any); // Saturday

      expect(mockDb.getClosestPrice).toHaveBeenCalledWith('AAPL', '2024-12-14', 5);
      expect(result?.price).toBe(149.00);
      expect(result?.actualDate).toBe('2024-12-13');
    });

    it('returns null when no price within lookback', async () => {
      mockDb.getPrice.mockResolvedValue(null);
      mockDb.getClosestPrice.mockResolvedValue(null);

      const result = await getPriceAt('AAPL', '2024-12-14', mockDb as any);

      expect(result).toBeNull();
    });
  });

  describe('getPricesAtWindows', () => {
    it('returns prices for multiple window offsets', async () => {
      mockDb.getPrice
        .mockResolvedValueOnce({ ticker: 'AAPL', date: '2024-12-01', adjClose: 150 })
        .mockResolvedValueOnce({ ticker: 'AAPL', date: '2024-12-08', adjClose: 155 })
        .mockResolvedValueOnce({ ticker: 'AAPL', date: '2024-12-31', adjClose: 160 });

      const result = await getPricesAtWindows('AAPL', '2024-12-01', [0, 7, 30], mockDb as any);

      expect(result[0]?.price).toBe(150);
      expect(result[7]?.price).toBe(155);
      expect(result[30]?.price).toBe(160);
    });
  });

  describe('getValidatableWindows', () => {
    it('returns only mature windows', () => {
      const windows = getValidatableWindows('2024-11-01', [7, 30, 90, 180], '2024-12-15');

      // 44 days since Nov 1
      expect(windows).toContain(7);
      expect(windows).toContain(30);
      expect(windows).not.toContain(90);
      expect(windows).not.toContain(180);
    });

    it('returns empty array for recent date', () => {
      const windows = getValidatableWindows('2024-12-14', [7, 30, 90, 180], '2024-12-15');

      expect(windows).toHaveLength(0);
    });

    it('returns all windows for old date', () => {
      const windows = getValidatableWindows('2024-01-01', [7, 30, 90, 180], '2024-12-15');

      expect(windows).toEqual([7, 30, 90, 180]);
    });
  });

  describe('getPricesWithBaseline', () => {
    it('returns both ticker and baseline prices', async () => {
      // Use mockImplementation to handle parallel calls properly
      mockDb.getPrice.mockImplementation((ticker: string, date: string) => {
        if (ticker === 'AAPL' && date === '2024-12-01') {
          return Promise.resolve({ ticker: 'AAPL', date: '2024-12-01', adjClose: 150 });
        }
        if (ticker === 'AAPL' && date === '2024-12-08') {
          return Promise.resolve({ ticker: 'AAPL', date: '2024-12-08', adjClose: 155 });
        }
        if (ticker === 'SPY' && date === '2024-12-01') {
          return Promise.resolve({ ticker: 'SPY', date: '2024-12-01', adjClose: 500 });
        }
        if (ticker === 'SPY' && date === '2024-12-08') {
          return Promise.resolve({ ticker: 'SPY', date: '2024-12-08', adjClose: 510 });
        }
        return Promise.resolve(null);
      });

      const result = await getPricesWithBaseline('AAPL', '2024-12-01', [0, 7], mockDb as any);

      expect(result.ticker[0]?.price).toBe(150);
      expect(result.ticker[7]?.price).toBe(155);
      expect(result.baseline[0]?.price).toBe(500);
      expect(result.baseline[7]?.price).toBe(510);
    });

    it('uses SPY as default baseline', async () => {
      mockDb.getPrice.mockResolvedValue({ ticker: 'SPY', date: '2024-12-01', adjClose: 500 });

      await getPricesWithBaseline('AAPL', '2024-12-01', [0], mockDb as any);

      // Second call should be for SPY
      expect(mockDb.getPrice).toHaveBeenNthCalledWith(2, 'SPY', '2024-12-01');
    });

    it('allows custom baseline ticker', async () => {
      mockDb.getPrice.mockResolvedValue({ ticker: 'QQQ', date: '2024-12-01', adjClose: 400 });

      await getPricesWithBaseline('AAPL', '2024-12-01', [0], mockDb as any, 'QQQ');

      expect(mockDb.getPrice).toHaveBeenNthCalledWith(2, 'QQQ', '2024-12-01');
    });
  });
});
