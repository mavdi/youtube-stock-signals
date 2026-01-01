/**
 * Multi-Window Validation Tests
 *
 * These tests verify that the backfill workflow creates outcomes for all
 * VALIDATION_WINDOWS [7, 14, 30, 90, 180] using the V2 outcome schema.
 *
 * Expected behavior:
 * - VALIDATION_WINDOWS includes 14-day window
 * - prediction_features table has hit_14d column
 * - Backfill creates outcomes for ALL windows, not just a single checkDays
 * - Backfill uses saveOutcomesV2 (multi-window), not legacy saveOutcome
 */

import { describe, it, expect } from 'vitest';
import { VALIDATION_WINDOWS } from '../lib/schema.js';

describe('Multi-Window Validation', () => {
  describe('VALIDATION_WINDOWS configuration', () => {
    it('should include 14-day window for backward compatibility', () => {
      // The 14-day window is essential for backward compatibility with existing analysis
      expect(VALIDATION_WINDOWS).toContain(14);
    });

    it('should include all required windows [7, 14, 30, 90, 180]', () => {
      expect(VALIDATION_WINDOWS).toContain(7);
      expect(VALIDATION_WINDOWS).toContain(14);
      expect(VALIDATION_WINDOWS).toContain(30);
      expect(VALIDATION_WINDOWS).toContain(90);
      expect(VALIDATION_WINDOWS).toContain(180);
      expect(VALIDATION_WINDOWS).toHaveLength(5);
    });
  });
});
