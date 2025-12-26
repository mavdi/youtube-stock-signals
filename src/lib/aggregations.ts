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
