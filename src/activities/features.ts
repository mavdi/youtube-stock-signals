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
