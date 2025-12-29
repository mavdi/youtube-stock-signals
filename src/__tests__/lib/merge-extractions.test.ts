import { describe, it, expect } from 'vitest';
import { mergeAndDedupe, MergeConflict, filterLowConfidence, MIN_CONFIDENCE } from '../../lib/merge-extractions.js';
import { ExtractedMention } from '../../lib/schema.js';

describe('mergeAndDedupe', () => {
  it('should pass through single mentions unchanged', () => {
    const results: ExtractedMention[][] = [[
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.6 },
    ]];

    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(2);
    expect(conflicts).toHaveLength(0);
  });

  it('should dedupe same ticker with same sentiment - keep highest confidence', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.6 }],
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.9 }],
    ];

    const { merged } = mergeAndDedupe(results);
    expect(merged).toHaveLength(1);
    expect(merged[0].confidence).toBe(0.9);
  });

  it('should handle conflicting sentiment - higher confidence wins, log conflict', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 }],
      [{ ticker: 'AAPL', sentiment: 'bearish', confidence: 0.6 }],
    ];

    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(1);
    expect(merged[0].sentiment).toBe('bullish'); // Higher confidence
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].ticker).toBe('AAPL');
  });

  it('should merge results from multiple chunks', () => {
    const results: ExtractedMention[][] = [
      [{ ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 }],
      [{ ticker: 'MSFT', sentiment: 'bearish', confidence: 0.7 }],
      [{ ticker: 'GOOGL', sentiment: 'bullish', confidence: 0.9 }],
    ];

    const { merged } = mergeAndDedupe(results);
    expect(merged).toHaveLength(3);
  });

  it('should handle empty results', () => {
    const results: ExtractedMention[][] = [[], [], []];
    const { merged, conflicts } = mergeAndDedupe(results);
    expect(merged).toHaveLength(0);
    expect(conflicts).toHaveLength(0);
  });
});

describe('filterLowConfidence', () => {
  it('should filter out mentions below MIN_CONFIDENCE', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.2 }, // Below threshold
      { ticker: 'GOOGL', sentiment: 'bullish', confidence: 0.5 },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(2);
    expect(filtered.find((m: ExtractedMention) => m.ticker === 'MSFT')).toBeUndefined();
  });

  it('should keep mentions at exactly MIN_CONFIDENCE', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: MIN_CONFIDENCE },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(1);
  });

  it('should return empty array when all below threshold', () => {
    const mentions: ExtractedMention[] = [
      { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.1 },
      { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.2 },
    ];

    const filtered = filterLowConfidence(mentions);
    expect(filtered).toHaveLength(0);
  });
});
