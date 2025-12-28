import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { backfillPricesForTicker, getPriceRange } from '../../activities/prices.js';
import { initDatabase, getDatabase } from '../../lib/db.js';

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

describe('getPriceRange', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    // Insert test prices
    const stmt = db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume,
        adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, ?, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `);

    stmt.run('SPY', '2024-06-10', 500, 500);
    stmt.run('SPY', '2024-06-11', 502, 502);
    stmt.run('SPY', '2024-06-12', 498, 498);
    stmt.run('SPY', '2024-06-13', 505, 505);
    stmt.run('SPY', '2024-06-14', 510, 510);
  });

  afterEach(() => {
    db.close();
  });

  it('should return prices within date range', async () => {
    const prices = await getPriceRange('SPY', '2024-06-11', '2024-06-13');

    expect(prices).toHaveLength(3);
    expect(prices[0].date).toBe('2024-06-11');
    expect(prices[0].adjClose).toBe(502);
    expect(prices[2].date).toBe('2024-06-13');
    expect(prices[2].adjClose).toBe(505);
  });

  it('should return prices ordered by date ascending', async () => {
    const prices = await getPriceRange('SPY', '2024-06-10', '2024-06-14');

    expect(prices).toHaveLength(5);
    for (let i = 1; i < prices.length; i++) {
      expect(prices[i].date > prices[i - 1].date).toBe(true);
    }
  });

  it('should return empty array for unknown ticker', async () => {
    const prices = await getPriceRange('UNKNOWN', '2024-06-10', '2024-06-14');
    expect(prices).toEqual([]);
  });

  it('should return empty array for date range with no data', async () => {
    const prices = await getPriceRange('SPY', '2024-01-01', '2024-01-10');
    expect(prices).toEqual([]);
  });
});
