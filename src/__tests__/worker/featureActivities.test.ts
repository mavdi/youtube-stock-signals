import { describe, it, expect } from 'vitest';
import * as featureActivities from '../../activities/features.js';

describe('Feature Activities Registration', () => {
  it('should export getMentionsForFeatureBuild', () => {
    expect(typeof featureActivities.getMentionsForFeatureBuild).toBe('function');
  });

  it('should export buildPredictionFeatures', () => {
    expect(typeof featureActivities.buildPredictionFeatures).toBe('function');
  });

  it('should export savePredictionFeatures', () => {
    expect(typeof featureActivities.savePredictionFeatures).toBe('function');
  });

  it('should export getChannelPopulationStats', () => {
    expect(typeof featureActivities.getChannelPopulationStats).toBe('function');
  });

  it('should export getTickerPopulationStats', () => {
    expect(typeof featureActivities.getTickerPopulationStats).toBe('function');
  });

  it('should export getChannelFeaturesForPrediction', () => {
    expect(typeof featureActivities.getChannelFeaturesForPrediction).toBe('function');
  });

  it('should export getTickerFeaturesForPrediction', () => {
    expect(typeof featureActivities.getTickerFeaturesForPrediction).toBe('function');
  });

  it('should export getChannelTickerCrossFeatures', () => {
    expect(typeof featureActivities.getChannelTickerCrossFeatures).toBe('function');
  });

  it('should export getMentionForFeatures', () => {
    expect(typeof featureActivities.getMentionForFeatures).toBe('function');
  });

  it('should export getOutcomesForMention', () => {
    expect(typeof featureActivities.getOutcomesForMention).toBe('function');
  });

  it('should export getMarketContextFeatures', () => {
    expect(typeof featureActivities.getMarketContextFeatures).toBe('function');
  });

  it('should be importable as a module for worker registration', async () => {
    // This test verifies that all feature activities can be spread into an activities object
    // which is how the worker registers them
    const allActivities = {
      ...featureActivities,
    };

    // All feature activities should be present
    const expectedActivities = [
      'getMentionsForFeatureBuild',
      'buildPredictionFeatures',
      'savePredictionFeatures',
      'getChannelPopulationStats',
      'getTickerPopulationStats',
      'getChannelFeaturesForPrediction',
      'getTickerFeaturesForPrediction',
      'getChannelTickerCrossFeatures',
      'getMentionForFeatures',
      'getOutcomesForMention',
      'getMarketContextFeatures',
    ];

    for (const activityName of expectedActivities) {
      expect(allActivities).toHaveProperty(activityName);
      expect(typeof allActivities[activityName as keyof typeof allActivities]).toBe('function');
    }
  });
});
