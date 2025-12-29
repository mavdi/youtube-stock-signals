# Epic 4: Aggregations & Time Series Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build channel-level and ticker-level aggregation functions with Bayesian smoothing, time series snapshots, and daily/rebuild workflows.

**Architecture:** Core calculation functions (Bayesian smoothing, accuracy, velocity, trends) feed into aggregation builders. Daily workflow creates snapshots for channels and tickers, orchestrated by dailyPipelineWorkflow. Rebuild workflow backfills historical snapshots.

**Tech Stack:** TypeScript, better-sqlite3, Temporal workflows, Vitest for testing

---

## Phase 1: Core Calculation Functions

### Task 1: Bayesian Smoothing Function

**Files:**
- Create: `src/lib/aggregations.ts`
- Create: `src/__tests__/lib/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// src/__tests__/lib/aggregations.test.ts
import { describe, it, expect } from 'vitest';
import { calculateSmoothedAccuracy } from '../../lib/aggregations.js';

describe('calculateSmoothedAccuracy', () => {
  const POPULATION_MEAN = 0.5;

  describe('shrinkage behavior', () => {
    it('should shrink small samples toward prior', () => {
      // 3 hits out of 5 = 60% raw, but n=5 is small
      const result = calculateSmoothedAccuracy(3, 5, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.533, 2); // Pulled toward 50%
      expect(result.confidence).toBeCloseTo(0.333, 2);
      expect(result.sampleSize).toBe(5);
    });

    it('should preserve large samples almost unchanged', () => {
      // 60 hits out of 100 = 60% raw, high confidence
      const result = calculateSmoothedAccuracy(60, 100, POPULATION_MEAN);

      expect(result.raw).toBeCloseTo(0.60, 2);
      expect(result.smoothed).toBeCloseTo(0.591, 2); // Barely moved
      expect(result.confidence).toBeCloseTo(0.909, 2);
    });

    it('should return prior for zero samples', () => {
      const result = calculateSmoothedAccuracy(0, 0, POPULATION_MEAN);

      expect(result.raw).toBeNull();
      expect(result.smoothed).toBe(POPULATION_MEAN);
      expect(result.confidence).toBe(0);
      expect(result.sampleSize).toBe(0);
    });
  });

  describe('extreme values', () => {
    it('should handle perfect accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(5, 5, 0.5);

      expect(result.raw).toBe(1.0);
      expect(result.smoothed).toBeCloseTo(0.667, 2);
    });

    it('should handle zero accuracy with small sample', () => {
      const result = calculateSmoothedAccuracy(0, 5, 0.5);

      expect(result.raw).toBe(0.0);
      expect(result.smoothed).toBeCloseTo(0.333, 2);
    });
  });

  describe('confidence scaling', () => {
    it('should scale confidence with sample size', () => {
      const n5 = calculateSmoothedAccuracy(3, 5, 0.5);
      const n20 = calculateSmoothedAccuracy(12, 20, 0.5);
      const n100 = calculateSmoothedAccuracy(60, 100, 0.5);

      expect(n5.confidence).toBeCloseTo(0.333, 2);
      expect(n20.confidence).toBeCloseTo(0.667, 2);
      expect(n100.confidence).toBeCloseTo(0.909, 2);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Write minimal implementation**

```typescript
// src/lib/aggregations.ts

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: PASS (all 7 tests)

**Step 5: Commit**

```bash
git add src/lib/aggregations.ts src/__tests__/lib/aggregations.test.ts
git commit -m "feat(e4.1): add calculateSmoothedAccuracy with Bayesian shrinkage"
```

---

### Task 2: Velocity Metrics Calculation

**Files:**
- Modify: `src/lib/aggregations.ts`
- Modify: `src/__tests__/lib/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/lib/aggregations.test.ts
import { calculateSmoothedAccuracy, calculateVelocityMetrics } from '../../lib/aggregations.js';

describe('calculateVelocityMetrics', () => {
  it('should calculate videos per day for 7d and 30d', () => {
    const result = calculateVelocityMetrics(7, 14);

    expect(result.videosPerDay7d).toBeCloseTo(1.0, 2);    // 7/7
    expect(result.videosPerDay30d).toBeCloseTo(0.467, 2); // 14/30
  });

  it('should calculate velocity trend as ratio of recent to longer-term', () => {
    // 7 videos in 7 days (1/day), 14 in 30 days (0.467/day)
    // Trend = 1 / 0.467 = 2.14 (accelerating)
    const result = calculateVelocityMetrics(7, 14);

    expect(result.velocityTrend).toBeCloseTo(2.14, 1);
  });

  it('should return null velocity trend when no 30d videos', () => {
    const result = calculateVelocityMetrics(3, 0);

    expect(result.videosPerDay7d).toBeCloseTo(0.429, 2);
    expect(result.videosPerDay30d).toBe(0);
    expect(result.velocityTrend).toBeNull();
  });

  it('should handle zero videos', () => {
    const result = calculateVelocityMetrics(0, 0);

    expect(result.videosPerDay7d).toBe(0);
    expect(result.videosPerDay30d).toBe(0);
    expect(result.velocityTrend).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: FAIL with "calculateVelocityMetrics is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/lib/aggregations.ts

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/aggregations.ts src/__tests__/lib/aggregations.test.ts
git commit -m "feat(e4.4): add calculateVelocityMetrics for posting frequency"
```

---

### Task 3: Accuracy Trend Calculation

**Files:**
- Modify: `src/lib/aggregations.ts`
- Modify: `src/__tests__/lib/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/lib/aggregations.test.ts
import {
  calculateSmoothedAccuracy,
  calculateVelocityMetrics,
  calculateAccuracyTrend
} from '../../lib/aggregations.js';

describe('calculateAccuracyTrend', () => {
  it('should calculate positive trend when improving', () => {
    // 80% at 30d, 60% at 90d = +20 percentage points improvement
    const trend = calculateAccuracyTrend(0.8, 0.6);
    expect(trend).toBeCloseTo(0.2, 2);
  });

  it('should calculate negative trend when declining', () => {
    // 50% at 30d, 70% at 90d = -20 percentage points decline
    const trend = calculateAccuracyTrend(0.5, 0.7);
    expect(trend).toBeCloseTo(-0.2, 2);
  });

  it('should return null when accuracy_30d is null', () => {
    const trend = calculateAccuracyTrend(null, 0.6);
    expect(trend).toBeNull();
  });

  it('should return null when accuracy_90d is null', () => {
    const trend = calculateAccuracyTrend(0.7, null);
    expect(trend).toBeNull();
  });

  it('should return null when both are null', () => {
    const trend = calculateAccuracyTrend(null, null);
    expect(trend).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: FAIL with "calculateAccuracyTrend is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/lib/aggregations.ts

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/aggregations.ts src/__tests__/lib/aggregations.test.ts
git commit -m "feat(e4.5): add calculateAccuracyTrend for tracking improvement"
```

---

### Task 4: Weighted Confidence Calculation

**Files:**
- Modify: `src/lib/aggregations.ts`
- Modify: `src/__tests__/lib/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/lib/aggregations.test.ts
import {
  calculateSmoothedAccuracy,
  calculateVelocityMetrics,
  calculateAccuracyTrend,
  calculateWeightedConfidence,
  type MentionWithChannelAccuracy
} from '../../lib/aggregations.js';

describe('calculateWeightedConfidence', () => {
  it('should weight by smoothed accuracy and confidence', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.8, confidence: 0.9, raw: 0.8, sampleSize: 50 }
      },
      {
        confidence: 0.7,
        channelAccuracy: { smoothed: 0.5, confidence: 0.3, raw: 0.6, sampleSize: 5 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // Weight1 = 0.8 × 0.9 = 0.72
    // Weight2 = 0.5 × 0.3 = 0.15
    // Weighted = (0.9 × 0.72 + 0.7 × 0.15) / (0.72 + 0.15) = 0.865
    expect(weighted).toBeCloseTo(0.865, 2);
  });

  it('should ignore zero-confidence channels', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.7, confidence: 0.8, raw: 0.7, sampleSize: 40 }
      },
      {
        confidence: 0.95,
        channelAccuracy: { smoothed: 0.5, confidence: 0, raw: null, sampleSize: 0 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);

    // Second mention has zero weight
    expect(weighted).toBeCloseTo(0.9, 2);
  });

  it('should return null for empty mentions', () => {
    const weighted = calculateWeightedConfidence([]);
    expect(weighted).toBeNull();
  });

  it('should return null when all channels have zero confidence', () => {
    const mentions: MentionWithChannelAccuracy[] = [
      {
        confidence: 0.9,
        channelAccuracy: { smoothed: 0.5, confidence: 0, raw: null, sampleSize: 0 }
      }
    ];

    const weighted = calculateWeightedConfidence(mentions);
    expect(weighted).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: FAIL with "calculateWeightedConfidence is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/lib/aggregations.ts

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/aggregations.ts src/__tests__/lib/aggregations.test.ts
git commit -m "feat(e4.2): add calculateWeightedConfidence for ticker aggregations"
```

---

## Phase 2: Schema Updates

### Task 5: Add New Columns to channel_features

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/lib/db.test.ts
describe('channel_features schema migration', () => {
  it('should have velocity columns after migration', () => {
    const db = initDatabase(':memory:');
    const columns = db.prepare('PRAGMA table_info(channel_features)').all() as { name: string }[];
    const columnNames = columns.map(c => c.name);

    expect(columnNames).toContain('videos_per_day_7d');
    expect(columnNames).toContain('videos_per_day_30d');
    expect(columnNames).toContain('velocity_trend');
    expect(columnNames).toContain('accuracy_trend');
    expect(columnNames).toContain('avg_confidence_30d');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/db.test.ts`
Expected: FAIL with "expect(columnNames).toContain('videos_per_day_7d')"

**Step 3: Write minimal implementation**

```typescript
// Add to src/lib/db.ts after the outcomes migration (around line 265)

  // Migration: Add E4 columns to channel_features table
  const cfColumns = db.prepare(`PRAGMA table_info(channel_features)`).all();
  const cfColumnNames = (cfColumns as { name: string }[]).map(c => c.name);

  if (!cfColumnNames.includes('videos_per_day_7d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN videos_per_day_7d REAL`);
  }
  if (!cfColumnNames.includes('videos_per_day_30d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN videos_per_day_30d REAL`);
  }
  if (!cfColumnNames.includes('velocity_trend')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN velocity_trend REAL`);
  }
  if (!cfColumnNames.includes('accuracy_trend')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN accuracy_trend REAL`);
  }
  if (!cfColumnNames.includes('avg_confidence_30d')) {
    db.exec(`ALTER TABLE channel_features ADD COLUMN avg_confidence_30d REAL`);
  }
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/db.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e4.4): add velocity and trend columns to channel_features"
```

---

### Task 6: Create ticker_aggregations Table

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/lib/db.test.ts
describe('ticker_aggregations table', () => {
  it('should exist with correct schema', () => {
    const db = initDatabase(':memory:');
    const columns = db.prepare('PRAGMA table_info(ticker_aggregations)').all() as { name: string }[];
    const columnNames = columns.map(c => c.name);

    expect(columnNames).toContain('ticker');
    expect(columnNames).toContain('date');
    expect(columnNames).toContain('mention_count_7d');
    expect(columnNames).toContain('mention_count_30d');
    expect(columnNames).toContain('mention_velocity_7d');
    expect(columnNames).toContain('bullish_ratio_7d');
    expect(columnNames).toContain('bullish_ratio_30d');
    expect(columnNames).toContain('avg_confidence_7d');
    expect(columnNames).toContain('avg_confidence_30d');
    expect(columnNames).toContain('weighted_avg_confidence_7d');
    expect(columnNames).toContain('weighted_avg_confidence_30d');
    expect(columnNames).toContain('hit_rate_7d');
    expect(columnNames).toContain('hit_rate_30d');
    expect(columnNames).toContain('unique_channels_7d');
    expect(columnNames).toContain('unique_channels_30d');
  });

  it('should have composite primary key on ticker and date', () => {
    const db = initDatabase(':memory:');

    // Insert first row
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
      VALUES ('AAPL', '2024-01-01', 5, 10, 2, 4)
    `).run();

    // Same ticker, different date should work
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
      VALUES ('AAPL', '2024-01-02', 6, 11, 3, 5)
    `).run();

    // Duplicate should fail
    expect(() => {
      db.prepare(`
        INSERT INTO ticker_aggregations (ticker, date, mention_count_7d, mention_count_30d, unique_channels_7d, unique_channels_30d)
        VALUES ('AAPL', '2024-01-01', 7, 12, 4, 6)
      `).run();
    }).toThrow();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/lib/db.test.ts`
Expected: FAIL with "no such table: ticker_aggregations"

**Step 3: Write minimal implementation**

```typescript
// Add to SCHEMA constant in src/lib/db.ts (after channel_features table)

  -- Per-ticker daily aggregations
  CREATE TABLE IF NOT EXISTS ticker_aggregations (
    ticker TEXT NOT NULL,
    date TEXT NOT NULL,

    -- Volume metrics
    mention_count_7d INTEGER NOT NULL DEFAULT 0,
    mention_count_30d INTEGER NOT NULL DEFAULT 0,
    mention_velocity_7d REAL,

    -- Sentiment metrics
    bullish_ratio_7d REAL,
    bullish_ratio_30d REAL,

    -- Confidence (raw average)
    avg_confidence_7d REAL,
    avg_confidence_30d REAL,

    -- Confidence (weighted by channel accuracy)
    weighted_avg_confidence_7d REAL,
    weighted_avg_confidence_30d REAL,

    -- Hit rates
    hit_rate_7d REAL,
    hit_rate_30d REAL,

    -- Diversity metrics
    unique_channels_7d INTEGER NOT NULL DEFAULT 0,
    unique_channels_30d INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (ticker, date)
  );

  CREATE INDEX IF NOT EXISTS idx_ticker_agg_date ON ticker_aggregations(date);
  CREATE INDEX IF NOT EXISTS idx_ticker_agg_ticker ON ticker_aggregations(ticker);
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/lib/db.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat(e4.2): add ticker_aggregations table schema"
```

---

## Phase 3: Database Activities for Aggregations

### Task 7: Channel Accuracy Query with Maturity Filter

**Files:**
- Create: `src/activities/aggregations.ts`
- Create: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// src/__tests__/activities/aggregations.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { getChannelAccuracy } from '../../activities/aggregations.js';

describe('getChannelAccuracy', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');

    // Seed channel
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test Channel', '2024-01-01')`).run();

    // Seed video
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-05-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-01')`).run();
  });

  it('should exclude immature outcomes from accuracy calculation', async () => {
    const db = getDatabase();

    // Mention on June 1 - 30d outcome matures July 1 (AFTER snapshot June 15)
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v2', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    // Mention on May 1 - 30d outcome matures May 31 (BEFORE snapshot June 15)
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v1', 'AAPL', 'bullish', 0.8, '2024-05-01', '2024-05-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (2, 30, 0, 0.02, 'validated', '2024-05-01', '2024-05-31', '2024-05-31')`).run();

    const result = await getChannelAccuracy('ch1', '2024-06-15', 30);

    // Should only count May 1 mention (mature), not June 1 (immature)
    expect(result.total).toBe(1);
    expect(result.hits).toBe(0);
  });

  it('should include all mature outcomes', async () => {
    const db = getDatabase();

    // Both mentions have mature outcomes by July 15
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v2', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v1', 'AAPL', 'bullish', 0.8, '2024-05-01', '2024-05-01')`).run();
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (2, 30, 0, 0.02, 'validated', '2024-05-01', '2024-05-31', '2024-05-31')`).run();

    const result = await getChannelAccuracy('ch1', '2024-07-15', 30);

    expect(result.total).toBe(2);
    expect(result.hits).toBe(1);
  });

  it('should apply Bayesian smoothing to hit rate', async () => {
    const db = getDatabase();

    // 3 hits out of 5 predictions
    for (let i = 1; i <= 5; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 3 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const result = await getChannelAccuracy('ch1', '2024-06-15', 30);

    expect(result.total).toBe(5);
    expect(result.hits).toBe(3);
    expect(result.hitRate.raw).toBeCloseTo(0.6, 2);
    expect(result.hitRate.smoothed).toBeCloseTo(0.533, 2); // Shrunk toward 0.5
    expect(result.hitRate.confidence).toBeCloseTo(0.333, 2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Write minimal implementation**

```typescript
// src/activities/aggregations.ts
import { getDatabase } from '../lib/db.js';
import { calculateSmoothedAccuracy, type SmoothedAccuracy } from '../lib/aggregations.js';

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

  // Calculate lookback start (windowDays back from snapshot)
  const lookbackStart = subtractDays(snapshotDate, windowDays);

  const result = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = ?
      AND o.mention_date >= ?
      AND o.mention_date <= ?
      -- CRITICAL: Only include outcomes that were KNOWN by snapshot date
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `).get(channelId, windowDays, lookbackStart, snapshotDate, snapshotDate) as { total: number; hits: number | null };

  const total = result.total ?? 0;
  const hits = result.hits ?? 0;

  return {
    total,
    hits,
    hitRate: calculateSmoothedAccuracy(hits, total, populationMean),
  };
}

function subtractDays(dateStr: string, days: number): string {
  const date = new Date(dateStr);
  date.setDate(date.getDate() - days);
  return date.toISOString().split('T')[0];
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.1): add getChannelAccuracy with maturity filter and Bayesian smoothing"
```

---

### Task 8: Get Active Tickers Query

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import { getChannelAccuracy, getActiveTickers } from '../../activities/aggregations.js';

describe('getActiveTickers', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Old', '2024-01-01')`).run();
  });

  it('should return tickers with mentions in last 90 days', async () => {
    const db = getDatabase();

    // Recent mention (within 90 days of 2024-06-15)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();

    // Old mention (outside 90 days)
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'MSFT', 'bullish', 0.8, '2024-01-01', '2024-01-01')`).run();

    const tickers = await getActiveTickers('2024-06-15');

    expect(tickers).toContain('AAPL');
    expect(tickers).not.toContain('MSFT');
  });

  it('should return unique tickers only', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bearish', 0.7, '2024-06-01', '2024-06-01')`).run();

    const tickers = await getActiveTickers('2024-06-15');

    expect(tickers).toEqual(['AAPL']);
  });

  it('should return empty array when no active tickers', async () => {
    const tickers = await getActiveTickers('2024-06-15');
    expect(tickers).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "getActiveTickers is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts

/**
 * Get tickers with mentions in the last 90 days.
 */
export async function getActiveTickers(date: string): Promise<string[]> {
  const db = getDatabase();
  const cutoff = subtractDays(date, 90);

  const rows = db.prepare(`
    SELECT DISTINCT m.ticker
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE date(v.published_at) >= ?
  `).all(cutoff) as { ticker: string }[];

  return rows.map(r => r.ticker);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.2): add getActiveTickers query for recent mentions"
```

---

### Task 9: Get Ticker Mentions with Channel Accuracy

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import { getChannelAccuracy, getActiveTickers, getTickerMentionsWithChannelAccuracy } from '../../activities/aggregations.js';

describe('getTickerMentionsWithChannelAccuracy', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch2', 'Test', '2024-06-02')`).run();
  });

  it('should return mentions with channel accuracy info', async () => {
    const db = getDatabase();

    // Seed some mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'AAPL', 'bearish', 0.7, '2024-06-02', '2024-06-02')`).run();

    // Seed some outcomes for channel 1 accuracy
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (1, 30, 1, 0.02, 'validated', '2024-06-01', '2024-07-01', '2024-07-01')`).run();

    const mentions = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 7, 30);

    expect(mentions.length).toBe(2);
    expect(mentions[0].ticker).toBe('AAPL');
    expect(mentions[0].confidence).toBe(0.8);
    expect(mentions[0].sentiment).toBe('bullish');
    expect(mentions[0].channelId).toBe('ch1');
    // Channel accuracy should be calculated per channel
    expect(mentions[0].channelAccuracy).toBeDefined();
  });

  it('should filter by lookback days', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();

    // 7-day lookback from June 10 starts June 3
    const mentions7d = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 7, 30);
    expect(mentions7d.length).toBe(0); // June 1 is outside 7-day window

    const mentions30d = await getTickerMentionsWithChannelAccuracy('AAPL', '2024-06-10', 30, 30);
    expect(mentions30d.length).toBe(1); // June 1 is within 30-day window
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "getTickerMentionsWithChannelAccuracy is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts
import {
  calculateSmoothedAccuracy,
  type SmoothedAccuracy,
  type MentionWithChannelAccuracy as MentionAccuracyInfo
} from '../lib/aggregations.js';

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
  const lookbackStart = subtractDays(snapshotDate, lookbackDays);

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
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.2): add getTickerMentionsWithChannelAccuracy query"
```

---

### Task 10: Save Channel Features Activity

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import {
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  type ChannelFeaturesRow
} from '../../activities/aggregations.js';

describe('saveChannelFeatures', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    const db = getDatabase();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
  });

  it('should insert new channel features', async () => {
    const features: ChannelFeaturesRow = {
      channelId: 'ch1',
      date: '2024-06-15',
      accuracy7d: 0.75,
      accuracy30d: 0.70,
      accuracy90d: 0.65,
      accuracy180d: 0.60,
      accuracyTrend: 0.05,
      videos7d: 5,
      videos30d: 15,
      videosPerDay7d: 0.714,
      videosPerDay30d: 0.5,
      velocityTrend: 1.43,
      mentionsPerVideo7d: 2.5,
      mentionsPerVideo30d: 2.0,
      avgConfidence7d: 0.8,
      avgConfidence30d: 0.75,
      confidenceAccuracyCorr30d: 0.3,
      accuracyStddev30d: 0.1,
      sentimentRatio7d: 0.6,
      uniqueTickers7d: 10,
      uniqueTickers30d: 25,
    };

    await saveChannelFeatures(features);

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM channel_features WHERE channel_id = ? AND date = ?').get('ch1', '2024-06-15') as any;

    expect(row.accuracy_7d).toBeCloseTo(0.75, 2);
    expect(row.accuracy_trend).toBeCloseTo(0.05, 2);
    expect(row.videos_per_day_7d).toBeCloseTo(0.714, 2);
    expect(row.velocity_trend).toBeCloseTo(1.43, 2);
  });

  it('should upsert on conflict', async () => {
    const features1: ChannelFeaturesRow = {
      channelId: 'ch1',
      date: '2024-06-15',
      accuracy7d: 0.70,
      accuracy30d: null,
      accuracy90d: null,
      accuracy180d: null,
      accuracyTrend: null,
      videos7d: 5,
      videos30d: 10,
      videosPerDay7d: 0.5,
      videosPerDay30d: 0.33,
      velocityTrend: 1.5,
      mentionsPerVideo7d: null,
      mentionsPerVideo30d: null,
      avgConfidence7d: null,
      avgConfidence30d: null,
      confidenceAccuracyCorr30d: null,
      accuracyStddev30d: null,
      sentimentRatio7d: null,
      uniqueTickers7d: 0,
      uniqueTickers30d: 0,
    };

    await saveChannelFeatures(features1);

    const features2: ChannelFeaturesRow = {
      ...features1,
      accuracy7d: 0.80, // Updated
    };

    await saveChannelFeatures(features2);

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM channel_features WHERE channel_id = ?').all('ch1');
    expect(rows.length).toBe(1);
    expect((rows[0] as any).accuracy_7d).toBeCloseTo(0.80, 2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "saveChannelFeatures is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts

export interface ChannelFeaturesRow {
  channelId: string;
  date: string;
  accuracy7d: number | null;
  accuracy30d: number | null;
  accuracy90d: number | null;
  accuracy180d: number | null;
  accuracyTrend: number | null;
  videos7d: number;
  videos30d: number;
  videosPerDay7d: number | null;
  videosPerDay30d: number | null;
  velocityTrend: number | null;
  mentionsPerVideo7d: number | null;
  mentionsPerVideo30d: number | null;
  avgConfidence7d: number | null;
  avgConfidence30d: number | null;
  confidenceAccuracyCorr30d: number | null;
  accuracyStddev30d: number | null;
  sentimentRatio7d: number | null;
  uniqueTickers7d: number;
  uniqueTickers30d: number;
}

/**
 * Save channel features snapshot.
 */
export async function saveChannelFeatures(features: ChannelFeaturesRow): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO channel_features (
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d, accuracy_trend,
      videos_7d, videos_30d,
      videos_per_day_7d, videos_per_day_30d, velocity_trend,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, avg_confidence_30d,
      confidence_accuracy_corr_30d, accuracy_stddev_30d,
      sentiment_ratio_7d,
      unique_tickers_7d, unique_tickers_30d
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_id, date) DO UPDATE SET
      accuracy_7d = excluded.accuracy_7d,
      accuracy_30d = excluded.accuracy_30d,
      accuracy_90d = excluded.accuracy_90d,
      accuracy_180d = excluded.accuracy_180d,
      accuracy_trend = excluded.accuracy_trend,
      videos_7d = excluded.videos_7d,
      videos_30d = excluded.videos_30d,
      videos_per_day_7d = excluded.videos_per_day_7d,
      videos_per_day_30d = excluded.videos_per_day_30d,
      velocity_trend = excluded.velocity_trend,
      mentions_per_video_7d = excluded.mentions_per_video_7d,
      mentions_per_video_30d = excluded.mentions_per_video_30d,
      avg_confidence_7d = excluded.avg_confidence_7d,
      avg_confidence_30d = excluded.avg_confidence_30d,
      confidence_accuracy_corr_30d = excluded.confidence_accuracy_corr_30d,
      accuracy_stddev_30d = excluded.accuracy_stddev_30d,
      sentiment_ratio_7d = excluded.sentiment_ratio_7d,
      unique_tickers_7d = excluded.unique_tickers_7d,
      unique_tickers_30d = excluded.unique_tickers_30d
  `).run(
    features.channelId, features.date,
    features.accuracy7d, features.accuracy30d, features.accuracy90d, features.accuracy180d, features.accuracyTrend,
    features.videos7d, features.videos30d,
    features.videosPerDay7d, features.videosPerDay30d, features.velocityTrend,
    features.mentionsPerVideo7d, features.mentionsPerVideo30d,
    features.avgConfidence7d, features.avgConfidence30d,
    features.confidenceAccuracyCorr30d, features.accuracyStddev30d,
    features.sentimentRatio7d,
    features.uniqueTickers7d, features.uniqueTickers30d
  );
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.3): add saveChannelFeatures activity"
```

---

### Task 11: Save Ticker Aggregation Activity

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import {
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  saveTickerAggregation,
  type ChannelFeaturesRow,
  type TickerAggregationRow
} from '../../activities/aggregations.js';

describe('saveTickerAggregation', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('should insert new ticker aggregation', async () => {
    const agg: TickerAggregationRow = {
      ticker: 'AAPL',
      date: '2024-06-15',
      mentionCount7d: 5,
      mentionCount30d: 20,
      mentionVelocity7d: 0.714,
      bullishRatio7d: 0.8,
      bullishRatio30d: 0.7,
      avgConfidence7d: 0.85,
      avgConfidence30d: 0.80,
      weightedAvgConfidence7d: 0.82,
      weightedAvgConfidence30d: 0.78,
      hitRate7d: 0.6,
      hitRate30d: 0.55,
      uniqueChannels7d: 3,
      uniqueChannels30d: 8,
    };

    await saveTickerAggregation(agg);

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM ticker_aggregations WHERE ticker = ? AND date = ?').get('AAPL', '2024-06-15') as any;

    expect(row.mention_count_7d).toBe(5);
    expect(row.bullish_ratio_7d).toBeCloseTo(0.8, 2);
    expect(row.weighted_avg_confidence_7d).toBeCloseTo(0.82, 2);
  });

  it('should upsert on conflict', async () => {
    const agg1: TickerAggregationRow = {
      ticker: 'AAPL',
      date: '2024-06-15',
      mentionCount7d: 5,
      mentionCount30d: 20,
      mentionVelocity7d: 0.714,
      bullishRatio7d: 0.8,
      bullishRatio30d: 0.7,
      avgConfidence7d: 0.85,
      avgConfidence30d: 0.80,
      weightedAvgConfidence7d: null,
      weightedAvgConfidence30d: null,
      hitRate7d: null,
      hitRate30d: null,
      uniqueChannels7d: 3,
      uniqueChannels30d: 8,
    };

    await saveTickerAggregation(agg1);

    const agg2: TickerAggregationRow = {
      ...agg1,
      mentionCount7d: 10, // Updated
    };

    await saveTickerAggregation(agg2);

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM ticker_aggregations WHERE ticker = ?').all('AAPL');
    expect(rows.length).toBe(1);
    expect((rows[0] as any).mention_count_7d).toBe(10);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "saveTickerAggregation is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts

export interface TickerAggregationRow {
  ticker: string;
  date: string;
  mentionCount7d: number;
  mentionCount30d: number;
  mentionVelocity7d: number | null;
  bullishRatio7d: number | null;
  bullishRatio30d: number | null;
  avgConfidence7d: number | null;
  avgConfidence30d: number | null;
  weightedAvgConfidence7d: number | null;
  weightedAvgConfidence30d: number | null;
  hitRate7d: number | null;
  hitRate30d: number | null;
  uniqueChannels7d: number;
  uniqueChannels30d: number;
}

/**
 * Save ticker aggregation snapshot.
 */
export async function saveTickerAggregation(agg: TickerAggregationRow): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO ticker_aggregations (
      ticker, date,
      mention_count_7d, mention_count_30d, mention_velocity_7d,
      bullish_ratio_7d, bullish_ratio_30d,
      avg_confidence_7d, avg_confidence_30d,
      weighted_avg_confidence_7d, weighted_avg_confidence_30d,
      hit_rate_7d, hit_rate_30d,
      unique_channels_7d, unique_channels_30d
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticker, date) DO UPDATE SET
      mention_count_7d = excluded.mention_count_7d,
      mention_count_30d = excluded.mention_count_30d,
      mention_velocity_7d = excluded.mention_velocity_7d,
      bullish_ratio_7d = excluded.bullish_ratio_7d,
      bullish_ratio_30d = excluded.bullish_ratio_30d,
      avg_confidence_7d = excluded.avg_confidence_7d,
      avg_confidence_30d = excluded.avg_confidence_30d,
      weighted_avg_confidence_7d = excluded.weighted_avg_confidence_7d,
      weighted_avg_confidence_30d = excluded.weighted_avg_confidence_30d,
      hit_rate_7d = excluded.hit_rate_7d,
      hit_rate_30d = excluded.hit_rate_30d,
      unique_channels_7d = excluded.unique_channels_7d,
      unique_channels_30d = excluded.unique_channels_30d
  `).run(
    agg.ticker, agg.date,
    agg.mentionCount7d, agg.mentionCount30d, agg.mentionVelocity7d,
    agg.bullishRatio7d, agg.bullishRatio30d,
    agg.avgConfidence7d, agg.avgConfidence30d,
    agg.weightedAvgConfidence7d, agg.weightedAvgConfidence30d,
    agg.hitRate7d, agg.hitRate30d,
    agg.uniqueChannels7d, agg.uniqueChannels30d
  );
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.2): add saveTickerAggregation activity"
```

---

## Phase 4: Aggregation Calculation Functions

### Task 12: Calculate Channel Features

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import { calculateChannelFeatures } from '../../activities/aggregations.js';

describe('calculateChannelFeatures', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test', '2024-01-01')`).run();
  });

  it('should calculate all feature fields', async () => {
    const db = getDatabase();

    // Seed videos
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test1', '2024-06-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch1', 'Test2', '2024-06-05')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v3', 'ch1', 'Test3', '2024-06-08')`).run();

    // Seed mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-01', '2024-06-01')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'MSFT', 'bearish', 0.7, '2024-06-05', '2024-06-05')`).run();

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.channelId).toBe('ch1');
    expect(features.date).toBe('2024-06-10');
    expect(features.videos7d).toBe(3);
    expect(features.videosPerDay7d).toBeCloseTo(0.429, 2); // 3/7
    expect(features.uniqueTickers7d).toBe(2);
  });

  it('should calculate accuracy with Bayesian smoothing', async () => {
    const db = getDatabase();

    // Seed video and mentions with outcomes
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-03-01')`).run();

    for (let i = 1; i <= 5; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 3 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    // 3/5 = 60% raw, smoothed toward 50%
    expect(features.accuracy30d).toBeCloseTo(0.533, 2);
  });

  it('should calculate velocity trend', async () => {
    const db = getDatabase();

    // 7 videos in last 7 days, 14 in last 30 days
    for (let i = 0; i < 7; i++) {
      db.prepare(`INSERT INTO videos (id, channel_id, title, published_at)
        VALUES ('v${i}', 'ch1', 'Test', '2024-06-${(10 - i).toString().padStart(2, '0')}')`).run();
    }
    for (let i = 7; i < 14; i++) {
      db.prepare(`INSERT INTO videos (id, channel_id, title, published_at)
        VALUES ('v${i}', 'ch1', 'Test', '2024-05-${(20 - (i - 7)).toString().padStart(2, '0')}')`).run();
    }

    const features = await calculateChannelFeatures('ch1', '2024-06-10');

    expect(features.videos7d).toBe(7);
    expect(features.videos30d).toBe(14);
    expect(features.velocityTrend).toBeCloseTo(2.14, 1); // Accelerating
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "calculateChannelFeatures is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts
import {
  calculateSmoothedAccuracy,
  calculateVelocityMetrics,
  calculateAccuracyTrend,
  type SmoothedAccuracy
} from '../lib/aggregations.js';

/**
 * Calculate all channel features for a given date.
 */
export async function calculateChannelFeatures(
  channelId: string,
  date: string
): Promise<ChannelFeaturesRow> {
  const db = getDatabase();

  // Get video counts
  const videos7d = getVideoCount(db, channelId, date, 7);
  const videos30d = getVideoCount(db, channelId, date, 30);

  // Calculate velocity metrics
  const velocity = calculateVelocityMetrics(videos7d, videos30d);

  // Get accuracy for each window
  const acc7d = await getChannelAccuracy(channelId, date, 7);
  const acc30d = await getChannelAccuracy(channelId, date, 30);
  const acc90d = await getChannelAccuracy(channelId, date, 90);
  const acc180d = await getChannelAccuracy(channelId, date, 180);

  // Calculate accuracy trend
  const accuracyTrend = calculateAccuracyTrend(
    acc30d.hitRate.smoothed,
    acc90d.hitRate.smoothed
  );

  // Get mention stats
  const mentionStats7d = getMentionStats(db, channelId, date, 7);
  const mentionStats30d = getMentionStats(db, channelId, date, 30);

  return {
    channelId,
    date,
    accuracy7d: acc7d.hitRate.smoothed,
    accuracy30d: acc30d.hitRate.smoothed,
    accuracy90d: acc90d.hitRate.smoothed,
    accuracy180d: acc180d.hitRate.smoothed,
    accuracyTrend,
    videos7d,
    videos30d,
    videosPerDay7d: velocity.videosPerDay7d,
    videosPerDay30d: velocity.videosPerDay30d,
    velocityTrend: velocity.velocityTrend,
    mentionsPerVideo7d: videos7d > 0 ? mentionStats7d.totalMentions / videos7d : null,
    mentionsPerVideo30d: videos30d > 0 ? mentionStats30d.totalMentions / videos30d : null,
    avgConfidence7d: mentionStats7d.avgConfidence,
    avgConfidence30d: mentionStats30d.avgConfidence,
    confidenceAccuracyCorr30d: null, // TODO: Calculate correlation if needed
    accuracyStddev30d: null, // TODO: Calculate stddev if needed
    sentimentRatio7d: mentionStats7d.bullishRatio,
    uniqueTickers7d: mentionStats7d.uniqueTickers,
    uniqueTickers30d: mentionStats30d.uniqueTickers,
  };
}

function getVideoCount(db: any, channelId: string, date: string, days: number): number {
  const start = subtractDays(date, days);
  const result = db.prepare(`
    SELECT COUNT(*) as count
    FROM videos
    WHERE channel_id = ?
      AND date(published_at) >= ?
      AND date(published_at) <= ?
  `).get(channelId, start, date) as { count: number };
  return result.count;
}

interface MentionStats {
  totalMentions: number;
  avgConfidence: number | null;
  bullishRatio: number | null;
  uniqueTickers: number;
}

function getMentionStats(db: any, channelId: string, date: string, days: number): MentionStats {
  const start = subtractDays(date, days);
  const result = db.prepare(`
    SELECT
      COUNT(*) as total,
      AVG(m.confidence) as avgConfidence,
      SUM(CASE WHEN m.sentiment = 'bullish' THEN 1 ELSE 0 END) as bullishCount,
      COUNT(DISTINCT m.ticker) as uniqueTickers
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `).get(channelId, start, date) as {
    total: number;
    avgConfidence: number | null;
    bullishCount: number;
    uniqueTickers: number;
  };

  return {
    totalMentions: result.total,
    avgConfidence: result.avgConfidence,
    bullishRatio: result.total > 0 ? result.bullishCount / result.total : null,
    uniqueTickers: result.uniqueTickers,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.3): add calculateChannelFeatures with all metrics"
```

---

### Task 13: Calculate Ticker Aggregation

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import { calculateTickerAggregation } from '../../activities/aggregations.js';

describe('calculateTickerAggregation', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test', '2024-06-05')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v2', 'ch2', 'Test', '2024-06-06')`).run();
  });

  it('should calculate mention counts and velocity', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'AAPL', 'bearish', 0.7, '2024-06-06', '2024-06-06')`).run();

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.ticker).toBe('AAPL');
    expect(agg.mentionCount7d).toBe(2);
    expect(agg.mentionVelocity7d).toBeCloseTo(0.286, 2); // 2/7
    expect(agg.uniqueChannels7d).toBe(2);
  });

  it('should calculate bullish ratio', async () => {
    const db = getDatabase();

    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.8, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v1', 'AAPL', 'bullish', 0.7, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES ('v2', 'AAPL', 'bearish', 0.9, '2024-06-06', '2024-06-06')`).run();

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.bullishRatio7d).toBeCloseTo(0.667, 2); // 2/3
  });

  it('should calculate weighted confidence using channel accuracy', async () => {
    const db = getDatabase();

    // Seed mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (1, 'v1', 'AAPL', 'bullish', 0.9, '2024-06-05', '2024-06-05')`).run();
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (2, 'v2', 'AAPL', 'bullish', 0.7, '2024-06-06', '2024-06-06')`).run();

    // Seed outcomes for channel 1 (to build accuracy)
    for (let i = 3; i <= 12; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'TSLA', 'bullish', 0.8, '2024-03-01', '2024-03-01')`).run();
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 10 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')`).run();
    }

    const agg = await calculateTickerAggregation('AAPL', '2024-06-10');

    expect(agg.avgConfidence7d).toBeCloseTo(0.8, 2); // (0.9 + 0.7) / 2
    // Weighted should favor channel 1 which has some accuracy data
    expect(agg.weightedAvgConfidence7d).toBeDefined();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "calculateTickerAggregation is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts
import { calculateWeightedConfidence } from '../lib/aggregations.js';

/**
 * Calculate all ticker aggregation metrics for a given date.
 */
export async function calculateTickerAggregation(
  ticker: string,
  date: string
): Promise<TickerAggregationRow> {
  // Get mentions with channel accuracy for 7d and 30d
  const mentions7d = await getTickerMentionsWithChannelAccuracy(ticker, date, 7, 30);
  const mentions30d = await getTickerMentionsWithChannelAccuracy(ticker, date, 30, 30);

  // Calculate basic stats
  const stats7d = calculateTickerStats(mentions7d);
  const stats30d = calculateTickerStats(mentions30d);

  // Calculate weighted confidence
  const mentionsForWeighting7d = mentions7d.map(m => ({
    confidence: m.confidence,
    channelAccuracy: m.channelAccuracy,
  }));
  const mentionsForWeighting30d = mentions30d.map(m => ({
    confidence: m.confidence,
    channelAccuracy: m.channelAccuracy,
  }));

  return {
    ticker,
    date,
    mentionCount7d: mentions7d.length,
    mentionCount30d: mentions30d.length,
    mentionVelocity7d: mentions7d.length / 7,
    bullishRatio7d: stats7d.bullishRatio,
    bullishRatio30d: stats30d.bullishRatio,
    avgConfidence7d: stats7d.avgConfidence,
    avgConfidence30d: stats30d.avgConfidence,
    weightedAvgConfidence7d: calculateWeightedConfidence(mentionsForWeighting7d),
    weightedAvgConfidence30d: calculateWeightedConfidence(mentionsForWeighting30d),
    hitRate7d: null, // Would need ticker-level outcomes
    hitRate30d: null,
    uniqueChannels7d: stats7d.uniqueChannels,
    uniqueChannels30d: stats30d.uniqueChannels,
  };
}

interface TickerStats {
  avgConfidence: number | null;
  bullishRatio: number | null;
  uniqueChannels: number;
}

function calculateTickerStats(mentions: TickerMentionWithAccuracy[]): TickerStats {
  if (mentions.length === 0) {
    return { avgConfidence: null, bullishRatio: null, uniqueChannels: 0 };
  }

  const avgConfidence = mentions.reduce((sum, m) => sum + m.confidence, 0) / mentions.length;
  const bullishCount = mentions.filter(m => m.sentiment === 'bullish').length;
  const bullishRatio = bullishCount / mentions.length;
  const uniqueChannels = new Set(mentions.map(m => m.channelId)).size;

  return { avgConfidence, bullishRatio, uniqueChannels };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.2): add calculateTickerAggregation with weighted confidence"
```

---

## Phase 5: Workflows

### Task 14: Daily Aggregations Workflow

**Files:**
- Create: `src/workflows/dailyAggregations.ts`
- Create: `src/__tests__/workflows/dailyAggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// src/__tests__/workflows/dailyAggregations.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock activities
const mockGetAllChannels = vi.fn();
const mockCalculateChannelFeatures = vi.fn();
const mockSaveChannelFeatures = vi.fn();
const mockGetActiveTickers = vi.fn();
const mockCalculateTickerAggregation = vi.fn();
const mockSaveTickerAggregation = vi.fn();

vi.mock('@temporalio/workflow', () => ({
  proxyActivities: () => ({
    getAllChannels: mockGetAllChannels,
    calculateChannelFeatures: mockCalculateChannelFeatures,
    saveChannelFeatures: mockSaveChannelFeatures,
    getActiveTickers: mockGetActiveTickers,
    calculateTickerAggregation: mockCalculateTickerAggregation,
    saveTickerAggregation: mockSaveTickerAggregation,
  }),
  log: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

describe('dailyAggregationsWorkflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should process all channels and active tickers', async () => {
    mockGetAllChannels.mockResolvedValue([
      { id: 'ch1', name: 'Channel 1' },
      { id: 'ch2', name: 'Channel 2' },
    ]);
    mockGetActiveTickers.mockResolvedValue(['AAPL', 'MSFT', 'TSLA']);
    mockCalculateChannelFeatures.mockResolvedValue({ channelId: 'ch1', date: '2024-06-15' });
    mockCalculateTickerAggregation.mockResolvedValue({ ticker: 'AAPL', date: '2024-06-15' });

    // Import after mocks are set up
    const { dailyAggregationsWorkflow } = await import('../../workflows/dailyAggregations.js');
    const result = await dailyAggregationsWorkflow('2024-06-15');

    expect(result.date).toBe('2024-06-15');
    expect(result.channelsProcessed).toBe(2);
    expect(result.tickersProcessed).toBe(3);
    expect(mockCalculateChannelFeatures).toHaveBeenCalledTimes(2);
    expect(mockSaveChannelFeatures).toHaveBeenCalledTimes(2);
    expect(mockCalculateTickerAggregation).toHaveBeenCalledTimes(3);
    expect(mockSaveTickerAggregation).toHaveBeenCalledTimes(3);
  });

  it('should skip weekends', async () => {
    const { dailyAggregationsWorkflow } = await import('../../workflows/dailyAggregations.js');
    const result = await dailyAggregationsWorkflow('2024-06-15'); // Saturday

    // Note: 2024-06-15 is actually a Saturday
    // The workflow should check and skip
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/dailyAggregations.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Write minimal implementation**

```typescript
// src/workflows/dailyAggregations.ts
import { proxyActivities, log } from '@temporalio/workflow';
import type { ChannelFeaturesRow, TickerAggregationRow } from '../activities/aggregations.js';

interface ChannelInfo {
  id: string;
  name: string;
}

const activities = proxyActivities<{
  getAllChannels: () => Promise<ChannelInfo[]>;
  calculateChannelFeatures: (channelId: string, date: string) => Promise<ChannelFeaturesRow>;
  saveChannelFeatures: (features: ChannelFeaturesRow) => Promise<void>;
  getActiveTickers: (date: string) => Promise<string[]>;
  calculateTickerAggregation: (ticker: string, date: string) => Promise<TickerAggregationRow>;
  saveTickerAggregation: (agg: TickerAggregationRow) => Promise<void>;
}>({
  startToCloseTimeout: '10 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

export interface AggregationsReport {
  date: string;
  channelsProcessed: number;
  tickersProcessed: number;
  skipped: boolean;
  skipReason?: string;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

export async function dailyAggregationsWorkflow(
  date: string
): Promise<AggregationsReport> {
  log.info('Starting daily aggregations', { date });

  // Skip weekends
  if (isWeekend(date)) {
    log.info('Skipping weekend', { date });
    return {
      date,
      channelsProcessed: 0,
      tickersProcessed: 0,
      skipped: true,
      skipReason: 'weekend',
    };
  }

  // Build channel features
  const channels = await activities.getAllChannels();
  log.info('Processing channels', { count: channels.length });

  for (const channel of channels) {
    const features = await activities.calculateChannelFeatures(channel.id, date);
    await activities.saveChannelFeatures(features);
  }

  // Build ticker aggregations
  const tickers = await activities.getActiveTickers(date);
  log.info('Processing tickers', { count: tickers.length });

  for (const ticker of tickers) {
    const agg = await activities.calculateTickerAggregation(ticker, date);
    await activities.saveTickerAggregation(agg);
  }

  log.info('Daily aggregations complete', {
    channelsProcessed: channels.length,
    tickersProcessed: tickers.length,
  });

  return {
    date,
    channelsProcessed: channels.length,
    tickersProcessed: tickers.length,
    skipped: false,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/workflows/dailyAggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/dailyAggregations.ts src/__tests__/workflows/dailyAggregations.test.ts
git commit -m "feat(e4.3): add dailyAggregationsWorkflow"
```

---

### Task 15: Get All Channels Activity

**Files:**
- Modify: `src/activities/aggregations.ts`
- Modify: `src/__tests__/activities/aggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// Add to src/__tests__/activities/aggregations.test.ts
import { getAllChannels } from '../../activities/aggregations.js';

describe('getAllChannels', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('should return all channels', async () => {
    const db = getDatabase();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Channel 1', '2024-01-01')`).run();
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch2', 'Channel 2', '2024-01-02')`).run();

    const channels = await getAllChannels();

    expect(channels.length).toBe(2);
    expect(channels[0].id).toBe('ch1');
    expect(channels[0].name).toBe('Channel 1');
  });

  it('should return empty array when no channels', async () => {
    const channels = await getAllChannels();
    expect(channels).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: FAIL with "getAllChannels is not exported"

**Step 3: Write minimal implementation**

```typescript
// Add to src/activities/aggregations.ts

export interface ChannelInfo {
  id: string;
  name: string;
}

/**
 * Get all channels from the database.
 */
export async function getAllChannels(): Promise<ChannelInfo[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT id, name FROM channels ORDER BY added_at
  `).all() as ChannelInfo[];

  return rows;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/aggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/aggregations.ts src/__tests__/activities/aggregations.test.ts
git commit -m "feat(e4.3): add getAllChannels activity"
```

---

### Task 16: Rebuild Aggregations Workflow

**Files:**
- Create: `src/workflows/rebuildAggregations.ts`
- Create: `src/__tests__/workflows/rebuildAggregations.test.ts`

**Step 1: Write the failing test**

```typescript
// src/__tests__/workflows/rebuildAggregations.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetAllChannels = vi.fn();
const mockCalculateChannelFeatures = vi.fn();
const mockSaveChannelFeatures = vi.fn();
const mockGetActiveTickers = vi.fn();
const mockCalculateTickerAggregation = vi.fn();
const mockSaveTickerAggregation = vi.fn();

vi.mock('@temporalio/workflow', () => ({
  proxyActivities: () => ({
    getAllChannels: mockGetAllChannels,
    calculateChannelFeatures: mockCalculateChannelFeatures,
    saveChannelFeatures: mockSaveChannelFeatures,
    getActiveTickers: mockGetActiveTickers,
    calculateTickerAggregation: mockCalculateTickerAggregation,
    saveTickerAggregation: mockSaveTickerAggregation,
  }),
  log: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

describe('rebuildAggregationsWorkflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAllChannels.mockResolvedValue([{ id: 'ch1', name: 'Test' }]);
    mockGetActiveTickers.mockResolvedValue(['AAPL']);
    mockCalculateChannelFeatures.mockResolvedValue({ channelId: 'ch1' });
    mockCalculateTickerAggregation.mockResolvedValue({ ticker: 'AAPL' });
  });

  it('should process all non-weekend dates in range', async () => {
    const { rebuildAggregationsWorkflow } = await import('../../workflows/rebuildAggregations.js');

    // Monday to Friday = 5 days
    const result = await rebuildAggregationsWorkflow('2024-06-03', '2024-06-07');

    expect(result.startDate).toBe('2024-06-03');
    expect(result.endDate).toBe('2024-06-07');
    expect(result.daysProcessed).toBe(5);
    expect(mockCalculateChannelFeatures).toHaveBeenCalledTimes(5);
    expect(mockCalculateTickerAggregation).toHaveBeenCalledTimes(5);
  });

  it('should skip weekends', async () => {
    const { rebuildAggregationsWorkflow } = await import('../../workflows/rebuildAggregations.js');

    // Friday to Monday = 2 weekdays (Sat/Sun skipped)
    const result = await rebuildAggregationsWorkflow('2024-06-07', '2024-06-10');

    expect(result.daysProcessed).toBe(2); // Friday + Monday
  });

  it('should report total snapshots created', async () => {
    mockGetAllChannels.mockResolvedValue([
      { id: 'ch1', name: 'Channel 1' },
      { id: 'ch2', name: 'Channel 2' },
    ]);
    mockGetActiveTickers.mockResolvedValue(['AAPL', 'MSFT']);

    const { rebuildAggregationsWorkflow } = await import('../../workflows/rebuildAggregations.js');
    const result = await rebuildAggregationsWorkflow('2024-06-03', '2024-06-03');

    expect(result.channelSnapshots).toBe(2); // 2 channels × 1 day
    expect(result.tickerSnapshots).toBe(2);  // 2 tickers × 1 day
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/rebuildAggregations.test.ts`
Expected: FAIL with "Cannot find module"

**Step 3: Write minimal implementation**

```typescript
// src/workflows/rebuildAggregations.ts
import { proxyActivities, log } from '@temporalio/workflow';
import type { ChannelFeaturesRow, TickerAggregationRow, ChannelInfo } from '../activities/aggregations.js';

const activities = proxyActivities<{
  getAllChannels: () => Promise<ChannelInfo[]>;
  calculateChannelFeatures: (channelId: string, date: string) => Promise<ChannelFeaturesRow>;
  saveChannelFeatures: (features: ChannelFeaturesRow) => Promise<void>;
  getActiveTickers: (date: string) => Promise<string[]>;
  calculateTickerAggregation: (ticker: string, date: string) => Promise<TickerAggregationRow>;
  saveTickerAggregation: (agg: TickerAggregationRow) => Promise<void>;
}>({
  startToCloseTimeout: '10 minutes',
  retry: {
    maximumAttempts: 3,
  },
});

export interface RebuildAggregationsReport {
  startDate: string;
  endDate: string;
  daysProcessed: number;
  channelSnapshots: number;
  tickerSnapshots: number;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

function getDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = new Date(startDate);
  const end = new Date(endDate);

  while (current <= end) {
    dates.push(current.toISOString().split('T')[0]);
    current.setDate(current.getDate() + 1);
  }

  return dates;
}

export async function rebuildAggregationsWorkflow(
  startDate: string,
  endDate: string
): Promise<RebuildAggregationsReport> {
  log.info('Starting rebuild aggregations', { startDate, endDate });

  const dates = getDateRange(startDate, endDate);
  let channelSnapshots = 0;
  let tickerSnapshots = 0;
  let daysProcessed = 0;

  for (const date of dates) {
    // Skip weekends
    if (isWeekend(date)) continue;

    daysProcessed++;
    log.info('Processing date', { date, progress: `${daysProcessed}/${dates.length}` });

    // Build channel features
    const channels = await activities.getAllChannels();
    for (const channel of channels) {
      const features = await activities.calculateChannelFeatures(channel.id, date);
      await activities.saveChannelFeatures(features);
      channelSnapshots++;
    }

    // Build ticker aggregations
    const tickers = await activities.getActiveTickers(date);
    for (const ticker of tickers) {
      const agg = await activities.calculateTickerAggregation(ticker, date);
      await activities.saveTickerAggregation(agg);
      tickerSnapshots++;
    }
  }

  log.info('Rebuild aggregations complete', {
    daysProcessed,
    channelSnapshots,
    tickerSnapshots,
  });

  return {
    startDate,
    endDate,
    daysProcessed,
    channelSnapshots,
    tickerSnapshots,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/workflows/rebuildAggregations.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/rebuildAggregations.ts src/__tests__/workflows/rebuildAggregations.test.ts
git commit -m "feat(e4.7): add rebuildAggregationsWorkflow for backfill"
```

---

### Task 17: Wire Aggregations into dailyPipelineWorkflow

**Files:**
- Modify: `src/workflows/dailyPipeline.ts`
- Modify: `src/__tests__/workflows/dailyPipeline.test.ts` (if exists, or create minimal test)

**Step 1: Read current implementation**

Read `src/workflows/dailyPipeline.ts` to understand where to add the aggregations call.

**Step 2: Write the change**

```typescript
// Modify src/workflows/dailyPipeline.ts

// Add import at top
import { dailyAggregationsWorkflow, type AggregationsReport } from './dailyAggregations.js';

// Update interface (around line 23)
export interface DailyPipelineReport {
  date: string;
  priceSync: DailySyncResult | null;
  validation: ValidationReport | null;
  aggregations: AggregationsReport | null;  // Add this
  success: boolean;
  error?: string;
}

// Update initial report (around line 38)
const report: DailyPipelineReport = {
  date,
  priceSync: null,
  validation: null,
  aggregations: null,  // Add this
  success: false,
};

// Replace the TODO block (around line 67-72) with:
    // Phase 3: Aggregations (E4.3)
    log.info('Phase 3: Aggregations');
    report.aggregations = await executeChild(dailyAggregationsWorkflow, {
      args: [date],
      workflowId: `daily-aggregations-${date}`,
    });

// Update success log (around line 75)
    log.info('Daily pipeline completed successfully', {
      priceSyncTickers: report.priceSync.tickerCount,
      validationMentions: report.validation.mentionsProcessed,
      aggregationsChannels: report.aggregations?.channelsProcessed ?? 0,
      aggregationsTickers: report.aggregations?.tickersProcessed ?? 0,
    });
```

**Step 3: Run full test suite**

Run: `npm test -- src/__tests__/workflows`
Expected: PASS (or note any pre-existing failures)

**Step 4: Commit**

```bash
git add src/workflows/dailyPipeline.ts
git commit -m "feat(e4.3): wire dailyAggregationsWorkflow into dailyPipelineWorkflow"
```

---

## Phase 6: Worker Registration & Integration

### Task 18: Register Aggregation Activities in Worker

**Files:**
- Modify: `src/worker.ts`

**Step 1: Read current worker file**

Check `src/worker.ts` to see how activities are currently registered.

**Step 2: Add aggregation activities**

```typescript
// Add to imports
import {
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  saveTickerAggregation,
  calculateChannelFeatures,
  calculateTickerAggregation,
  getAllChannels,
} from './activities/aggregations.js';

// Add to activities object in worker creation
activities: {
  // ... existing activities ...

  // Aggregation activities
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  saveTickerAggregation,
  calculateChannelFeatures,
  calculateTickerAggregation,
  getAllChannels,
}
```

**Step 3: Export workflows**

```typescript
// Add to workflow exports (if using a barrel file or modify workflowsPath)
// In src/workflows/index.ts or similar:
export { dailyAggregationsWorkflow } from './dailyAggregations.js';
export { rebuildAggregationsWorkflow } from './rebuildAggregations.js';
```

**Step 4: Commit**

```bash
git add src/worker.ts src/workflows/index.ts
git commit -m "chore(e4): register aggregation activities and workflows"
```

---

### Task 19: Final Integration Test

**Files:**
- Create: `src/__tests__/integration/aggregations.integration.test.ts`

**Step 1: Write integration test**

```typescript
// src/__tests__/integration/aggregations.integration.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { initDatabase, getDatabase } from '../../lib/db.js';
import { calculateChannelFeatures, calculateTickerAggregation } from '../../activities/aggregations.js';

describe('Aggregations Integration', () => {
  beforeEach(() => {
    const db = initDatabase(':memory:');

    // Seed test data
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES ('ch1', 'Test Channel', '2024-01-01')`).run();
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES ('v1', 'ch1', 'Test Video', '2024-03-01')`).run();

    // Seed mentions with outcomes
    for (let i = 1; i <= 10; i++) {
      db.prepare(`
        INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
        VALUES (${i}, 'v1', 'AAPL', '${i <= 6 ? 'bullish' : 'bearish'}', ${0.7 + i * 0.02}, '2024-03-01', '2024-03-01')
      `).run();

      db.prepare(`
        INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
        VALUES (${i}, 30, ${i <= 6 ? 1 : 0}, 0.02, 'validated', '2024-03-01', '2024-03-31', '2024-03-31')
      `).run();
    }
  });

  it('should calculate channel features with Bayesian smoothing', async () => {
    const features = await calculateChannelFeatures('ch1', '2024-06-01');

    expect(features.channelId).toBe('ch1');
    expect(features.date).toBe('2024-06-01');

    // 6/10 = 60% raw, smoothed toward 50%
    // smoothed = (10/(10+10)) * 0.6 + (10/(10+10)) * 0.5 = 0.55
    expect(features.accuracy30d).toBeCloseTo(0.55, 2);

    expect(features.uniqueTickers30d).toBe(1); // Only AAPL
    expect(features.sentimentRatio7d).toBeDefined();
  });

  it('should calculate ticker aggregation with weighted confidence', async () => {
    const agg = await calculateTickerAggregation('AAPL', '2024-06-01');

    expect(agg.ticker).toBe('AAPL');
    expect(agg.mentionCount30d).toBe(10);
    expect(agg.bullishRatio30d).toBeCloseTo(0.6, 2); // 6/10
    expect(agg.avgConfidence30d).toBeDefined();
    expect(agg.weightedAvgConfidence30d).toBeDefined();
  });

  it('should respect maturity filter in accuracy calculation', async () => {
    const db = getDatabase();

    // Add immature outcome (mention today, window not yet mature)
    db.prepare(`
      INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date)
      VALUES (100, 'v1', 'TSLA', 'bullish', 0.9, '2024-05-15', '2024-05-15')
    `).run();
    db.prepare(`
      INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at)
      VALUES (100, 30, 1, 0.02, 'validated', '2024-05-15', '2024-06-14', '2024-06-14')
    `).run();

    // Snapshot on June 1 should NOT include May 15 mention (matures June 14)
    const features = await calculateChannelFeatures('ch1', '2024-06-01');

    // Should still only count the 10 original March mentions
    // The May 15 mention is immature by June 1
    expect(features.accuracy30d).toBeCloseTo(0.55, 2);
  });
});
```

**Step 2: Run integration test**

Run: `npm test -- src/__tests__/integration/aggregations.integration.test.ts`
Expected: PASS

**Step 3: Run full test suite**

Run: `npm test`
Expected: All tests PASS (note any pre-existing workflow timeouts)

**Step 4: Commit**

```bash
git add src/__tests__/integration/aggregations.integration.test.ts
git commit -m "test(e4): add aggregations integration tests"
```

---

## Summary

| Task | Description | Files |
|------|-------------|-------|
| 1 | Bayesian smoothing function | `src/lib/aggregations.ts` |
| 2 | Velocity metrics | `src/lib/aggregations.ts` |
| 3 | Accuracy trend | `src/lib/aggregations.ts` |
| 4 | Weighted confidence | `src/lib/aggregations.ts` |
| 5 | channel_features columns | `src/lib/db.ts` |
| 6 | ticker_aggregations table | `src/lib/db.ts` |
| 7 | getChannelAccuracy activity | `src/activities/aggregations.ts` |
| 8 | getActiveTickers activity | `src/activities/aggregations.ts` |
| 9 | getTickerMentionsWithChannelAccuracy | `src/activities/aggregations.ts` |
| 10 | saveChannelFeatures activity | `src/activities/aggregations.ts` |
| 11 | saveTickerAggregation activity | `src/activities/aggregations.ts` |
| 12 | calculateChannelFeatures | `src/activities/aggregations.ts` |
| 13 | calculateTickerAggregation | `src/activities/aggregations.ts` |
| 14 | dailyAggregationsWorkflow | `src/workflows/dailyAggregations.ts` |
| 15 | getAllChannels activity | `src/activities/aggregations.ts` |
| 16 | rebuildAggregationsWorkflow | `src/workflows/rebuildAggregations.ts` |
| 17 | Wire into dailyPipelineWorkflow | `src/workflows/dailyPipeline.ts` |
| 18 | Worker registration | `src/worker.ts` |
| 19 | Integration test | `src/__tests__/integration/` |

---

## Key Decisions

- **MIN_PREDICTIONS_FOR_ACCURACY = 20** (not 5, per design rationale)
- **PRIOR_STRENGTH = 10** for Bayesian smoothing
- **Population mean = 0.5** (random chance baseline)
- **Maturity filter**: `mention_date + window_days <= snapshot_date`
- **Weighted confidence**: `smoothed_accuracy × confidence` as weight
