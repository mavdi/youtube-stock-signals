import { describe, it, expect } from 'vitest';
import {
  channelSchema,
  videoSchema,
  mentionSchema,
  priceSchema,
  outcomeSchema,
  channelFeaturesSchema,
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
});
