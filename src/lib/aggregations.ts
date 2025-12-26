/**
 * Bayesian smoothed accuracy with confidence score.
 */
export interface SmoothedAccuracy {
  raw: number | null;    // Observed hit rate (null if n=0)
  smoothed: number;      // Bayesian estimate (always available)
  confidence: number;    // How much to trust this (0-1)
  sampleSize: number;
}

// Equivalent to 10 "prior observations"
const PRIOR_STRENGTH = 10;

/**
 * Calculate Bayesian-smoothed accuracy.
 *
 * Small samples are shrunk toward population mean to avoid extreme estimates.
 * Confidence indicates how much to trust the estimate.
 *
 * @param hits - Number of correct predictions
 * @param total - Total number of predictions
 * @param populationMean - Prior mean (default 0.5 = random chance)
 */
export function calculateSmoothedAccuracy(
  hits: number,
  total: number,
  populationMean: number = 0.5
): SmoothedAccuracy {
  if (total === 0) {
    return {
      raw: null,
      smoothed: populationMean,
      confidence: 0,
      sampleSize: 0,
    };
  }

  const raw = hits / total;

  // Bayesian update: weighted average of prior and observed
  // Weight = n / (n + prior_strength)
  const weight = total / (total + PRIOR_STRENGTH);
  const smoothed = weight * raw + (1 - weight) * populationMean;

  // Confidence scales with sample size
  const confidence = total / (total + PRIOR_STRENGTH);

  return { raw, smoothed, confidence, sampleSize: total };
}

export interface VelocityMetrics {
  videosPerDay7d: number;
  videosPerDay30d: number;
  velocityTrend: number | null;
}

/**
 * Calculate video posting velocity metrics.
 *
 * @param videos7d - Number of videos in last 7 days
 * @param videos30d - Number of videos in last 30 days
 */
export function calculateVelocityMetrics(
  videos7d: number,
  videos30d: number
): VelocityMetrics {
  const videosPerDay7d = videos7d / 7;
  const videosPerDay30d = videos30d / 30;

  // Trend: ratio of recent velocity to longer-term velocity
  // > 1.0 = posting more frequently recently
  // < 1.0 = slowing down
  const velocityTrend = videosPerDay30d > 0
    ? videosPerDay7d / videosPerDay30d
    : null;

  return { videosPerDay7d, videosPerDay30d, velocityTrend };
}

/**
 * Calculate accuracy trend as difference between 30d and 90d accuracy.
 *
 * Positive = improving, Negative = declining
 *
 * @param accuracy30d - 30-day accuracy (null if insufficient data)
 * @param accuracy90d - 90-day accuracy (null if insufficient data)
 */
export function calculateAccuracyTrend(
  accuracy30d: number | null,
  accuracy90d: number | null
): number | null {
  if (accuracy30d === null || accuracy90d === null) {
    return null;
  }

  return accuracy30d - accuracy90d;
}

export interface MentionWithChannelAccuracy {
  confidence: number;
  channelAccuracy: SmoothedAccuracy;
}

/**
 * Calculate weighted average confidence across mentions.
 *
 * Weight = smoothed_accuracy × confidence
 * This naturally down-weights channels with small sample sizes.
 *
 * @param mentions - Mentions with their source channel's accuracy
 */
export function calculateWeightedConfidence(
  mentions: MentionWithChannelAccuracy[]
): number | null {
  if (mentions.length === 0) return null;

  const weightedSum = mentions.reduce((sum, m) => {
    const weight = m.channelAccuracy.smoothed * m.channelAccuracy.confidence;
    return sum + m.confidence * weight;
  }, 0);

  const weightSum = mentions.reduce((sum, m) => {
    return sum + m.channelAccuracy.smoothed * m.channelAccuracy.confidence;
  }, 0);

  return weightSum > 0 ? weightedSum / weightSum : null;
}
