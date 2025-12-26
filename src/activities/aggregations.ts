// src/activities/aggregations.ts
import { getDatabase } from '../lib/db.js';
import { calculateSmoothedAccuracy, type SmoothedAccuracy } from '../lib/aggregations.js';
import { addDays } from '../lib/scoring.js';

export interface AccuracyResult {
  total: number;
  hits: number;
  hitRate: SmoothedAccuracy;
}

/**
 * Get channel accuracy for a specific window with maturity filter.
 *
 * CRITICAL: Only includes outcomes that were KNOWN (mature) by the snapshot date.
 * An outcome is mature when: mention_date + window_days <= snapshot_date
 */
export async function getChannelAccuracy(
  channelId: string,
  snapshotDate: string,
  windowDays: number,
  populationMean: number = 0.5
): Promise<AccuracyResult> {
  const db = getDatabase();

  const result = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = ?
      AND o.mention_date <= ?
      -- CRITICAL: Only include outcomes that were KNOWN by snapshot date
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `).get(channelId, windowDays, snapshotDate, snapshotDate) as { total: number; hits: number | null };

  const total = result.total ?? 0;
  const hits = result.hits ?? 0;

  return {
    total,
    hits,
    hitRate: calculateSmoothedAccuracy(hits, total, populationMean),
  };
}

export interface TickerMentionWithAccuracy {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
  channelId: string;
  channelAccuracy: SmoothedAccuracy;
}

/**
 * Get mentions for a ticker with their source channel's accuracy.
 */
export async function getTickerMentionsWithChannelAccuracy(
  ticker: string,
  snapshotDate: string,
  lookbackDays: number,
  windowDays: number
): Promise<TickerMentionWithAccuracy[]> {
  const db = getDatabase();
  const lookbackStart = addDays(snapshotDate, -lookbackDays);

  // Get mentions
  const mentions = db.prepare(`
    SELECT
      m.id as mentionId,
      m.ticker,
      m.sentiment,
      m.confidence,
      v.channel_id as channelId
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE m.ticker = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `).all(ticker, lookbackStart, snapshotDate) as {
    mentionId: number;
    ticker: string;
    sentiment: 'bullish' | 'bearish';
    confidence: number;
    channelId: string;
  }[];

  // Get unique channel IDs
  const channelIds = [...new Set(mentions.map(m => m.channelId))];

  // Calculate accuracy for each channel
  const channelAccuracies = new Map<string, SmoothedAccuracy>();
  for (const channelId of channelIds) {
    const accuracy = await getChannelAccuracy(channelId, snapshotDate, windowDays);
    channelAccuracies.set(channelId, accuracy.hitRate);
  }

  // Combine mentions with channel accuracy
  return mentions.map(m => ({
    ...m,
    channelAccuracy: channelAccuracies.get(m.channelId)!,
  }));
}

/**
 * Get tickers with mentions in the last 90 days.
 */
export async function getActiveTickers(date: string): Promise<string[]> {
  const db = getDatabase();
  const cutoff = addDays(date, -90);

  const rows = db.prepare(`
    SELECT DISTINCT m.ticker
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE date(v.published_at) >= ?
  `).all(cutoff) as { ticker: string }[];

  return rows.map(r => r.ticker);
}
