import { describe, it, expect } from 'vitest';
import { parseTiingoTickersCsv } from '../../activities/tiingo-tickers.js';

describe('tiingo-tickers', () => {
  describe('parseTiingoTickersCsv', () => {
    it('should parse CSV content into ticker objects', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
AAPL,NASDAQ,Stock,USD,1980-12-12,
MSFT,NASDAQ,Stock,USD,1986-03-13,
BTC,CRYPTO,Crypto,USD,2014-01-01,`;

      const result = parseTiingoTickersCsv(csv);

      expect(result).toHaveLength(3);
      expect(result[0]).toEqual({
        ticker: 'AAPL',
        exchange: 'NASDAQ',
        assetType: 'Stock',
        startDate: '1980-12-12',
        endDate: null,
        name: null,
      });
    });

    it('should handle empty endDate', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
AAPL,NASDAQ,Stock,USD,1980-12-12,`;

      const result = parseTiingoTickersCsv(csv);
      expect(result[0].endDate).toBeNull();
    });

    it('should handle tickers with endDate (delisted)', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
TWTR,NYSE,Stock,USD,2013-11-07,2022-10-28`;

      const result = parseTiingoTickersCsv(csv);
      expect(result[0].endDate).toBe('2022-10-28');
    });

    it('should uppercase ticker symbols', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
aapl,NASDAQ,Stock,USD,1980-12-12,`;

      const result = parseTiingoTickersCsv(csv);
      expect(result[0].ticker).toBe('AAPL');
    });

    it('should handle empty lines', () => {
      const csv = `ticker,exchange,assetType,priceCurrency,startDate,endDate
AAPL,NASDAQ,Stock,USD,1980-12-12,

MSFT,NASDAQ,Stock,USD,1986-03-13,`;

      const result = parseTiingoTickersCsv(csv);
      expect(result).toHaveLength(2);
    });
  });

  // Integration test - uncomment to run against real Tiingo API
  // describe('fetchTiingoSupportedTickers', () => {
  //   it('should fetch and parse tickers from Tiingo', async () => {
  //     const result = await fetchTiingoSupportedTickers();
  //     expect(result.length).toBeGreaterThan(10000);
  //     expect(result[0]).toHaveProperty('ticker');
  //   }, 60000);
  // });
});
