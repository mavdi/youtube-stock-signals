import { describe, it, expect } from 'vitest';
import {
  channelSchema,
  videoSchema,
  mentionSchema,
  priceSchema,
  outcomeSchema,
  channelFeaturesSchema,
  extractionResultSchema,
  type Channel,
  type Video,
  type Mention,
} from '../../lib/schema.js';

describe('schema validation', () => {
  it('validates a valid channel', () => {
    const channel: Channel = {
      id: 'UC123',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    };
    expect(() => channelSchema.parse(channel)).not.toThrow();
  });

  it('validates a valid video', () => {
    const video: Video = {
      id: 'abc123',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: new Date().toISOString(),
      transcript: 'Some transcript text',
      processedAt: new Date().toISOString(),
    };
    expect(() => videoSchema.parse(video)).not.toThrow();
  });

  it('validates a valid mention', () => {
    const mention: Mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      reasoning: 'Speaker recommends buying',
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).not.toThrow();
  });

  it('rejects invalid sentiment', () => {
    const mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'neutral', // invalid
      confidence: 0.85,
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });

  it('rejects confidence out of range', () => {
    const mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 1.5, // invalid - must be 0-1
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });

  it('rejects empty string for channel id', () => {
    const channel = {
      id: '', // empty string not allowed
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    };
    expect(() => channelSchema.parse(channel)).toThrow();
  });

  it('rejects empty string for channel name', () => {
    const channel = {
      id: 'UC123',
      name: '', // empty string not allowed
      addedAt: new Date().toISOString(),
    };
    expect(() => channelSchema.parse(channel)).toThrow();
  });

  it('rejects empty string for video id', () => {
    const video = {
      id: '', // empty string not allowed
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: new Date().toISOString(),
      transcript: null,
      processedAt: null,
    };
    expect(() => videoSchema.parse(video)).toThrow();
  });

  it('rejects empty string for video channelId', () => {
    const video = {
      id: 'vid123',
      channelId: '', // empty string not allowed
      title: 'Test Video',
      publishedAt: new Date().toISOString(),
      transcript: null,
      processedAt: null,
    };
    expect(() => videoSchema.parse(video)).toThrow();
  });

  it('rejects empty string for video title', () => {
    const video = {
      id: 'vid123',
      channelId: 'UC123',
      title: '', // empty string not allowed
      publishedAt: new Date().toISOString(),
      transcript: null,
      processedAt: null,
    };
    expect(() => videoSchema.parse(video)).toThrow();
  });

  it('rejects empty string for mention ticker', () => {
    const mention = {
      id: 1,
      videoId: 'abc123',
      ticker: '', // empty string not allowed
      sentiment: 'bullish',
      confidence: 0.85,
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });

  it('rejects empty string for mention videoId', () => {
    const mention = {
      id: 1,
      videoId: '', // empty string not allowed
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });

  it('rejects empty string for price ticker', () => {
    const price = {
      ticker: '', // empty string not allowed
      date: '2024-01-01',
      close: 100.0,
    };
    expect(() => priceSchema.parse(price)).toThrow();
  });

  it('rejects empty string for channelFeatures channelId', () => {
    const features = {
      channelId: '', // empty string not allowed
      date: '2024-01-01',
      accuracy7d: 0.75,
      accuracy30d: 0.80,
      accuracy90d: null,
      accuracy180d: null,
      videos7d: 5,
      videos30d: 20,
      mentionsPerVideo7d: 2.5,
      mentionsPerVideo30d: 2.0,
      avgConfidence7d: 0.85,
      confidenceAccuracyCorr30d: null,
      accuracyStddev30d: null,
      sentimentRatio7d: 0.6,
      uniqueTickers7d: 10,
      uniqueTickers30d: 25,
    };
    expect(() => channelFeaturesSchema.parse(features)).toThrow();
  });
});

describe('extractionResultSchema', () => {
  it('should validate complete extraction with all fields', () => {
    const input = [{
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      reasoning: 'Strong earnings expected',
      prediction: 'expects to reach $200 by end of year',
      priceTarget: 200,
      timeframe: 'by end of year',
    }];

    const result = extractionResultSchema.parse(input);
    expect(result[0].prediction).toBe('expects to reach $200 by end of year');
    expect(result[0].priceTarget).toBe(200);
    expect(result[0].timeframe).toBe('by end of year');
  });

  it('should validate extraction without optional fields', () => {
    const input = [{
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
    }];

    const result = extractionResultSchema.parse(input);
    expect(result[0].prediction).toBeUndefined();
    expect(result[0].priceTarget).toBeUndefined();
    expect(result[0].timeframe).toBeUndefined();
  });

  it('should uppercase ticker', () => {
    const input = [{ ticker: 'aapl', sentiment: 'bullish', confidence: 0.5 }];
    const result = extractionResultSchema.parse(input);
    expect(result[0].ticker).toBe('AAPL');
  });

  it('should reject invalid sentiment', () => {
    const input = [{ ticker: 'AAPL', sentiment: 'neutral', confidence: 0.5 }];
    expect(() => extractionResultSchema.parse(input)).toThrow();
  });

  it('should clamp confidence to valid range', () => {
    const input = [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 1.5 }];
    // The schema should either clamp or reject values outside 0-1
    expect(() => extractionResultSchema.parse(input)).toThrow();
  });
});

describe('priceSchema (OHLCV)', () => {
  it('validates full OHLCV price record', () => {
    const validPrice = {
      ticker: 'aapl',
      date: '2024-12-15',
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
      divCash: 0.24,
      splitFactor: 1,
      fetchedAt: '2024-12-15T22:00:00.000Z',
    };

    const result = priceSchema.parse(validPrice);
    expect(result.ticker).toBe('AAPL'); // uppercase
    expect(result.adjClose).toBe(151.25);
  });

  it('applies defaults for divCash and splitFactor', () => {
    const minimalPrice = {
      ticker: 'AAPL',
      date: '2024-12-15',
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
      fetchedAt: '2024-12-15T22:00:00.000Z',
    };

    const result = priceSchema.parse(minimalPrice);
    expect(result.divCash).toBe(0);
    expect(result.splitFactor).toBe(1);
  });

  it('rejects price with missing required fields', () => {
    const invalidPrice = {
      ticker: 'AAPL',
      date: '2024-12-15',
      close: 151.25,
    };

    expect(() => priceSchema.parse(invalidPrice)).toThrow();
  });
});
