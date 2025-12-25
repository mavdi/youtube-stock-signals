import { describe, it, expect, beforeEach } from 'vitest';
import { lookupValidTicker, upsertValidTickers, logUnknownTicker, getUnknownTickers } from '../../activities/tickers';
import { getDatabase, initDatabase } from '../../lib/db';

describe('tickers activity', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  describe('upsertValidTickers', () => {
    it('should insert new valid tickers', async () => {
      const tickers = [
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
      ];

      await upsertValidTickers(tickers);

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM valid_tickers WHERE ticker = ?').get('AAPL') as any;
      expect(result).toBeDefined();
      expect(result.name).toBe('Apple Inc.');
      expect(result.exchange).toBe('NASDAQ');
    });

    it('should update existing ticker on conflict', async () => {
      const db = getDatabase();
      db.prepare(`
        INSERT INTO valid_tickers (ticker, name, exchange, asset_type, fetched_at)
        VALUES ('AAPL', 'Old Name', 'NYSE', 'Stock', '2024-01-01')
      `).run();

      await upsertValidTickers([
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
      ]);

      const result = db.prepare('SELECT * FROM valid_tickers WHERE ticker = ?').get('AAPL') as any;
      expect(result.name).toBe('Apple Inc.');
      expect(result.exchange).toBe('NASDAQ');
    });
  });

  describe('lookupValidTicker', () => {
    beforeEach(async () => {
      await upsertValidTickers([
        {
          ticker: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          assetType: 'Stock',
          startDate: '1980-12-12',
          endDate: null,
        },
        {
          ticker: 'BTC',
          name: 'Bitcoin',
          exchange: 'CRYPTO',
          assetType: 'Crypto',
          startDate: '2014-01-01',
          endDate: null,
        },
      ]);
    });

    it('should return ticker info for valid stock ticker', async () => {
      const result = await lookupValidTicker('AAPL');
      expect(result).toBeDefined();
      expect(result?.ticker).toBe('AAPL');
      expect(result?.assetType).toBe('Stock');
    });

    it('should return ticker info for crypto (non-equity)', async () => {
      const result = await lookupValidTicker('BTC');
      expect(result).toBeDefined();
      expect(result?.assetType).toBe('Crypto');
    });

    it('should return null for unknown ticker', async () => {
      const result = await lookupValidTicker('XYZFAKE');
      expect(result).toBeNull();
    });

    it('should be case-insensitive', async () => {
      const result = await lookupValidTicker('aapl');
      expect(result).toBeDefined();
      expect(result?.ticker).toBe('AAPL');
    });
  });

  describe('unknown ticker logging', () => {
    beforeEach(() => {
      initDatabase(':memory:');
    });

    describe('logUnknownTicker', () => {
      it('should log unknown ticker with count 1 on first occurrence', async () => {
        await logUnknownTicker('XYZFAKE');

        const db = getDatabase();
        const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE') as any;
        expect(result).toBeDefined();
        expect(result.ticker).toBe('XYZFAKE');
        expect(result.occurrences).toBe(1);
        expect(result.resolved).toBe(0);
      });

      it('should increment occurrences on repeat', async () => {
        await logUnknownTicker('XYZFAKE');
        await logUnknownTicker('XYZFAKE');
        await logUnknownTicker('XYZFAKE');

        const db = getDatabase();
        const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE') as any;
        expect(result.occurrences).toBe(3);
      });

      it('should uppercase ticker before logging', async () => {
        await logUnknownTicker('xyzfake');

        const db = getDatabase();
        const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE') as any;
        expect(result).toBeDefined();
      });
    });

    describe('getUnknownTickers', () => {
      beforeEach(async () => {
        await logUnknownTicker('AAA');
        await logUnknownTicker('BBB');
        await logUnknownTicker('BBB');
        await logUnknownTicker('CCC');
        await logUnknownTicker('CCC');
        await logUnknownTicker('CCC');

        // Mark AAA as resolved
        const db = getDatabase();
        db.prepare('UPDATE unknown_tickers SET resolved = 1 WHERE ticker = ?').run('AAA');
      });

      it('should return only pending (unresolved) tickers', async () => {
        const result = await getUnknownTickers({ pendingOnly: true });
        const tickers = result.map(r => r.ticker);
        expect(tickers).toContain('BBB');
        expect(tickers).toContain('CCC');
        expect(tickers).not.toContain('AAA');
      });

      it('should order by occurrences descending', async () => {
        const result = await getUnknownTickers({ pendingOnly: true, orderBy: 'occurrences' });
        expect(result[0].ticker).toBe('CCC');
        expect(result[0].occurrences).toBe(3);
        expect(result[1].ticker).toBe('BBB');
        expect(result[1].occurrences).toBe(2);
      });

      it('should respect limit parameter', async () => {
        const result = await getUnknownTickers({ pendingOnly: true, limit: 1 });
        expect(result.length).toBe(1);
      });
    });
  });
});
