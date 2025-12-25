import { describe, it, expect, vi, beforeEach } from 'vitest';
import { backfillPricesForTicker } from '../../activities/prices.js';

// Mock dependencies
vi.mock('../../activities/tiingo.js', () => ({
  fetchPriceRangeOHLCV: vi.fn(),
}));

vi.mock('../../activities/db.js', () => ({
  createDbActivities: vi.fn(() => mockDbActivities),
}));

const mockDbActivities = {
  getLatestPriceDate: vi.fn(),
  savePrices: vi.fn(),
};

import { fetchPriceRangeOHLCV } from '../../activities/tiingo.js';

describe('backfillPricesForTicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches full range for new ticker', async () => {
    mockDbActivities.getLatestPriceDate.mockResolvedValue(null);
    (fetchPriceRangeOHLCV as any).mockResolvedValue([
      { ticker: 'AAPL', date: '2024-01-01', adjClose: 150 },
      { ticker: 'AAPL', date: '2024-01-02', adjClose: 151 },
    ]);

    const result = await backfillPricesForTicker(
      'AAPL',
      '2024-01-01',
      '2024-01-02',
      mockDbActivities as any
    );

    expect(fetchPriceRangeOHLCV).toHaveBeenCalledWith('AAPL', '2024-01-01', '2024-01-02');
    expect(mockDbActivities.savePrices).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ ticker: 'AAPL' }),
    ]));
    expect(result.fetched).toBe(2);
  });

  it('fetches only delta for existing ticker', async () => {
    mockDbActivities.getLatestPriceDate.mockResolvedValue('2024-01-05');
    (fetchPriceRangeOHLCV as any).mockResolvedValue([
      { ticker: 'AAPL', date: '2024-01-06', adjClose: 152 },
    ]);

    const result = await backfillPricesForTicker(
      'AAPL',
      '2024-01-01',
      '2024-01-06',
      mockDbActivities as any
    );

    // Should start from day after latest, not from startDate
    expect(fetchPriceRangeOHLCV).toHaveBeenCalledWith('AAPL', '2024-01-06', '2024-01-06');
    expect(result.fetched).toBe(1);
    expect(result.startDate).toBe('2024-01-06');
  });

  it('returns zero fetched when already up to date', async () => {
    mockDbActivities.getLatestPriceDate.mockResolvedValue('2024-01-10');

    const result = await backfillPricesForTicker(
      'AAPL',
      '2024-01-01',
      '2024-01-05', // endDate before latest
      mockDbActivities as any
    );

    expect(fetchPriceRangeOHLCV).not.toHaveBeenCalled();
    expect(result.fetched).toBe(0);
  });

  it('handles API returning empty array', async () => {
    mockDbActivities.getLatestPriceDate.mockResolvedValue(null);
    (fetchPriceRangeOHLCV as any).mockResolvedValue([]);

    const result = await backfillPricesForTicker(
      'INVALID',
      '2024-01-01',
      '2024-01-05',
      mockDbActivities as any
    );

    expect(mockDbActivities.savePrices).not.toHaveBeenCalled();
    expect(result.fetched).toBe(0);
  });
});
