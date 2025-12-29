import { ExtractedMention } from './schema.js';

export interface MergeConflict {
  ticker: string;
  sentiments: Array<{ sentiment: string; confidence: number }>;
}

export interface MergeResult {
  merged: ExtractedMention[];
  conflicts: MergeConflict[];
}

export const MIN_CONFIDENCE = 0.3;

/**
 * Filter out mentions below the minimum confidence threshold.
 */
export function filterLowConfidence(mentions: ExtractedMention[]): ExtractedMention[] {
  return mentions.filter(m => m.confidence >= MIN_CONFIDENCE);
}

/**
 * Merge extraction results from multiple chunks and deduplicate.
 *
 * - Same ticker, same sentiment: keep highest confidence
 * - Same ticker, different sentiment: higher confidence wins, log conflict
 */
export function mergeAndDedupe(results: ExtractedMention[][]): MergeResult {
  const byTicker = new Map<string, ExtractedMention[]>();

  // Group by ticker
  for (const result of results) {
    for (const mention of result) {
      const existing = byTicker.get(mention.ticker) ?? [];
      existing.push(mention);
      byTicker.set(mention.ticker, existing);
    }
  }

  const merged: ExtractedMention[] = [];
  const conflicts: MergeConflict[] = [];

  for (const [ticker, mentions] of byTicker) {
    if (mentions.length === 1) {
      merged.push(mentions[0]);
      continue;
    }

    // Multiple mentions of same ticker
    const sentiments = new Set(mentions.map(m => m.sentiment));

    if (sentiments.size === 1) {
      // Same sentiment - take highest confidence
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
    } else {
      // Conflicting sentiment - higher confidence wins, log conflict
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
      conflicts.push({
        ticker,
        sentiments: mentions.map(m => ({
          sentiment: m.sentiment,
          confidence: m.confidence,
        })),
      });
    }
  }

  return { merged, conflicts };
}
