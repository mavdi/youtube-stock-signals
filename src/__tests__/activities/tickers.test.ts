import { describe, it, expect, beforeEach } from 'vitest';
import { lookupValidTicker, upsertValidTickers, logUnknownTicker, getUnknownTickers, normalizeTicker, NormalizeResult, resolveUnknownTicker, detectDelistedTickers } from '../../activities/tickers.js';
import { getDatabase, initDatabase } from '../../lib/db.js';
import { createDbActivities } from '../../activities/db.js';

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
        const tickers = result.map((r: { ticker: string }) => r.ticker);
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

  describe('normalizeTicker', () => {
    beforeEach(async () => {
      initDatabase(':memory:');
      // Seed valid tickers
      await upsertValidTickers([
        { ticker: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
        { ticker: 'META', name: 'Meta Platforms', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
        { ticker: 'GOOGL', name: 'Alphabet Class A', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
        { ticker: 'GOOG', name: 'Alphabet Class C', exchange: 'NASDAQ', assetType: 'Stock', startDate: null, endDate: null },
        { ticker: 'BTC', name: 'Bitcoin', exchange: 'CRYPTO', assetType: 'Crypto', startDate: null, endDate: null },
        { ticker: 'X', name: 'X Corp', exchange: 'NYSE', assetType: 'Stock', startDate: null, endDate: null },
      ]);
    });

    it('should return valid=true, isEquity=true for valid stock ticker', async () => {
      const result = await normalizeTicker('AAPL');
      expect(result).toEqual({
        original: 'AAPL',
        normalized: 'AAPL',
        valid: true,
        isEquity: true,
        exchange: 'NASDAQ',
      });
    });

    it('should apply alias FB → META', async () => {
      const result = await normalizeTicker('FB');
      expect(result.original).toBe('FB');
      expect(result.normalized).toBe('META');
      expect(result.valid).toBe(true);
      expect(result.isEquity).toBe(true);
    });

    it('should apply alias TWTR → X', async () => {
      const result = await normalizeTicker('TWTR');
      expect(result.normalized).toBe('X');
      expect(result.valid).toBe(true);
    });

    it('should NOT map GOOGL to GOOG (different share classes)', async () => {
      const result = await normalizeTicker('GOOGL');
      expect(result.normalized).toBe('GOOGL');
      expect(result.valid).toBe(true);
    });

    it('should return isEquity=false for crypto', async () => {
      const result = await normalizeTicker('BTC');
      expect(result.valid).toBe(true);
      expect(result.isEquity).toBe(false);
    });

    it('should return valid=false and log unknown ticker', async () => {
      const result = await normalizeTicker('XYZFAKE');
      expect(result.valid).toBe(false);
      expect(result.isEquity).toBe(false);

      // Check it was logged
      const db = getDatabase();
      const logged = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('XYZFAKE') as any;
      expect(logged).toBeDefined();
      expect(logged.occurrences).toBe(1);
    });

    it('should be case-insensitive', async () => {
      const result = await normalizeTicker('aapl');
      expect(result.normalized).toBe('AAPL');
      expect(result.valid).toBe(true);
    });
  });

  describe('resolveUnknownTicker', () => {
    beforeEach(async () => {
      initDatabase(':memory:');
      await logUnknownTicker('OLDTICKER');
      await logUnknownTicker('BADTICKER');
    });

    it('should mark ticker as resolved with alias', async () => {
      await resolveUnknownTicker('OLDTICKER', 'alias', 'NEWTICKER');

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('OLDTICKER') as any;
      expect(result.resolved).toBe(1);
      expect(result.resolved_to).toBe('NEWTICKER');
    });

    it('should mark ticker as ignored', async () => {
      await resolveUnknownTicker('BADTICKER', 'ignore');

      const db = getDatabase();
      const result = db.prepare('SELECT * FROM unknown_tickers WHERE ticker = ?').get('BADTICKER') as any;
      expect(result.resolved).toBe(2);
      expect(result.resolved_to).toBeNull();
    });

    it('should not re-log resolved ticker', async () => {
      await resolveUnknownTicker('OLDTICKER', 'ignore');

      // Try to log again
      await logUnknownTicker('OLDTICKER');

      const db = getDatabase();
      const result = db.prepare('SELECT occurrences FROM unknown_tickers WHERE ticker = ?').get('OLDTICKER') as any;
      // Occurrences should not increase for resolved ticker
      expect(result.occurrences).toBe(1);
    });
  });

  describe('detectDelistedTickers', () => {
    let db: ReturnType<typeof getDatabase>;
    let dbActivities: ReturnType<typeof createDbActivities>;

    beforeEach(async () => {
      initDatabase(':memory:');
      db = getDatabase();
      dbActivities = createDbActivities(db);

      // Seed valid_tickers with one active and one delisted
      db.exec(`
        INSERT INTO valid_tickers (ticker, name, exchange, asset_type, start_date, end_date, fetched_at)
        VALUES
          ('AAPL', 'Apple Inc', 'NASDAQ', 'Stock', '2000-01-01', NULL, '2024-12-15T00:00:00.000Z'),
          ('DELE', 'Delisted Corp', 'NYSE', 'Stock', '2015-01-01', '2024-06-15', '2024-12-15T00:00:00.000Z')
      `);

      // Seed mentions for both
      await dbActivities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await dbActivities.saveVideo({
        id: 'vid1',
        channelId: 'UC123',
        title: 'Test',
        publishedAt: '2024-01-15T00:00:00.000Z',
        transcript: 'test',
        processedAt: null,
      });
      await dbActivities.saveMention({
        videoId: 'vid1',
        ticker: 'AAPL',
        sentiment: 'bullish',
        confidence: 0.8,
        extractedAt: new Date().toISOString(),
      });
      await dbActivities.saveMention({
        videoId: 'vid1',
        ticker: 'DELE',
        sentiment: 'bearish',
        confidence: 0.7,
        extractedAt: new Date().toISOString(),
      });
    });

    it('detects tickers with end_date before today', async () => {
      const delisted = await detectDelistedTickers(db, '2024-12-15');

      expect(delisted).toHaveLength(1);
      expect(delisted[0].ticker).toBe('DELE');
      expect(delisted[0].endDate).toBe('2024-06-15');
    });

    it('returns empty array when no delisted tickers', async () => {
      // Remove the delisted ticker
      db.exec(`DELETE FROM valid_tickers WHERE ticker = 'DELE'`);
      db.exec(`DELETE FROM mentions WHERE ticker = 'DELE'`);

      const delisted = await detectDelistedTickers(db, '2024-12-15');

      expect(delisted).toHaveLength(0);
    });

    it('only includes tickers that have mentions', async () => {
      // Add another delisted ticker without mentions
      db.exec(`
        INSERT INTO valid_tickers (ticker, name, exchange, asset_type, start_date, end_date, fetched_at)
        VALUES ('GONE', 'Gone Corp', 'NYSE', 'Stock', '2010-01-01', '2023-01-01', '2024-12-15T00:00:00.000Z')
      `);

      const delisted = await detectDelistedTickers(db, '2024-12-15');

      expect(delisted).toHaveLength(1);
      expect(delisted[0].ticker).toBe('DELE');
    });
  });
});
