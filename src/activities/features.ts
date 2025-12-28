import { getDatabase } from '../lib/db.js';

export interface ChannelPopulationStats {
  avgAccuracy30d: number;
  avgVelocityTrend: number;
  avgConfidence30d: number;
}

/**
 * Get population-level statistics from the latest channel_features snapshot.
 * Used as priors for cold-start channels.
 */
export async function getChannelPopulationStats(): Promise<ChannelPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(accuracy_30d) as avg_accuracy_30d,
      AVG(velocity_trend) as avg_velocity_trend,
      AVG(avg_confidence_30d) as avg_confidence_30d
    FROM channel_features
    WHERE date = (SELECT MAX(date) FROM channel_features)
      AND accuracy_30d IS NOT NULL
  `).get() as {
    avg_accuracy_30d: number | null;
    avg_velocity_trend: number | null;
    avg_confidence_30d: number | null;
  } | undefined;

  return {
    avgAccuracy30d: row?.avg_accuracy_30d ?? 0.5,
    avgVelocityTrend: row?.avg_velocity_trend ?? 1.0,
    avgConfidence30d: row?.avg_confidence_30d ?? 0.5,
  };
}

export interface TickerPopulationStats {
  avgBullishRatio30d: number;
  avgMentionVelocity7d: number;
  avgWeightedConfidence30d: number;
  avgHitRate30d: number;
}

/**
 * Get population-level statistics from the latest ticker_aggregations snapshot.
 * Used as priors for cold-start tickers.
 */
export async function getTickerPopulationStats(): Promise<TickerPopulationStats> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      AVG(bullish_ratio_30d) as avg_bullish_ratio_30d,
      AVG(mention_velocity_7d) as avg_mention_velocity_7d,
      AVG(weighted_avg_confidence_30d) as avg_weighted_confidence_30d,
      AVG(hit_rate_30d) as avg_hit_rate_30d
    FROM ticker_aggregations
    WHERE date = (SELECT MAX(date) FROM ticker_aggregations)
      AND bullish_ratio_30d IS NOT NULL
  `).get() as {
    avg_bullish_ratio_30d: number | null;
    avg_mention_velocity_7d: number | null;
    avg_weighted_confidence_30d: number | null;
    avg_hit_rate_30d: number | null;
  } | undefined;

  return {
    avgBullishRatio30d: row?.avg_bullish_ratio_30d ?? 0.5,
    avgMentionVelocity7d: row?.avg_mention_velocity_7d ?? 1.0,
    avgWeightedConfidence30d: row?.avg_weighted_confidence_30d ?? 0.5,
    avgHitRate30d: row?.avg_hit_rate_30d ?? 0.5,
  };
}
