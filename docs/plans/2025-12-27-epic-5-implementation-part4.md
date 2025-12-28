# Epic 5: Implementation Plan (Part 4)

## Phase 6: Workflow & Integration

### Task 16: Add dailyFeatureBuildWorkflow

**Files:**
- Create: `src/workflows/dailyFeatureBuild.ts`
- Test: `src/__tests__/workflows/dailyFeatureBuild.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/dailyFeatureBuild.test.ts`:

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { dailyFeatureBuildWorkflow } from '../../workflows/dailyFeatureBuild.js';

describe('dailyFeatureBuildWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('should build features for all mentions', { timeout: 15000 }, async () => {
    const builtIds: number[] = [];

    const activities = {
      getMentionsForFeatureBuild: async () => [1, 2, 3],
      buildPredictionFeatures: async (mentionId: number) => {
        builtIds.push(mentionId);
        return {
          mentionId,
          ticker: 'AAPL',
          channelId: 'ch1',
          mentionDate: '2024-06-15',
          hit7d: null,
          hit30d: null,
          hit90d: null,
          hit180d: null,
          channelAccuracy7d: 0.5,
          channelAccuracy30d: 0.5,
          channelAccuracy90d: 0.5,
          channelAccuracyTrend: 0,
          channelVelocityTrend: 1,
          channelAvgConfidence30d: 0.5,
          channelVideos30d: 0,
          channelUniqueTickers30d: 0,
          tickerBullishRatio30d: 0.5,
          tickerMentionVelocity7d: 1,
          tickerWeightedConfidence30d: 0.5,
          tickerHitRate30d: 0.5,
          tickerUniqueChannels30d: 0,
          mentionConfidence: 0.8,
          mentionSentiment: 'bullish',
          channelTickerHitRate7d: null,
          channelTickerHitRate30d: null,
          channelTickerHitRate90d: null,
          channelTickerHitRate180d: null,
          channelTickerCount: 0,
          dayOfWeek: 6,
          isMonday: false,
          isFriday: false,
          dayOfMonth: 15,
          isMonthEnd: false,
          isMonthStart: false,
          spyReturn7d: null,
          spyRealizedVol20d: null,
          channelIsNew: true,
          tickerIsNew: true,
          channelSampleSize: 0,
          featuresBuiltAt: new Date().toISOString(),
        };
      },
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-15'],
        taskQueue: 'test',
        workflowId: 'test-feature-build-1',
      })
    );

    expect(result.date).toBe('2024-06-15');
    expect(result.mentionsProcessed).toBe(3);
    expect(result.errors).toHaveLength(0);
    expect(builtIds).toEqual([1, 2, 3]);
  });

  it('should skip weekends', { timeout: 15000 }, async () => {
    const activities = {
      getMentionsForFeatureBuild: async () => {
        throw new Error('Should not be called');
      },
      buildPredictionFeatures: async () => {
        throw new Error('Should not be called');
      },
      savePredictionFeatures: async () => {
        throw new Error('Should not be called');
      },
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-weekend',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    // 2024-06-16 is a Sunday
    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-16'],
        taskQueue: 'test-weekend',
        workflowId: 'test-feature-build-weekend',
      })
    );

    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('weekend');
  });

  it('should handle errors gracefully and continue', { timeout: 15000 }, async () => {
    let callCount = 0;

    const activities = {
      getMentionsForFeatureBuild: async () => [1, 2, 3],
      buildPredictionFeatures: async (mentionId: number) => {
        callCount++;
        if (mentionId === 2) {
          throw new Error('Failed to build features');
        }
        return {
          mentionId,
          ticker: 'AAPL',
          channelId: 'ch1',
          mentionDate: '2024-06-15',
          hit7d: null,
          hit30d: null,
          hit90d: null,
          hit180d: null,
          channelAccuracy7d: 0.5,
          channelAccuracy30d: 0.5,
          channelAccuracy90d: 0.5,
          channelAccuracyTrend: 0,
          channelVelocityTrend: 1,
          channelAvgConfidence30d: 0.5,
          channelVideos30d: 0,
          channelUniqueTickers30d: 0,
          tickerBullishRatio30d: 0.5,
          tickerMentionVelocity7d: 1,
          tickerWeightedConfidence30d: 0.5,
          tickerHitRate30d: 0.5,
          tickerUniqueChannels30d: 0,
          mentionConfidence: 0.8,
          mentionSentiment: 'bullish',
          channelTickerHitRate7d: null,
          channelTickerHitRate30d: null,
          channelTickerHitRate90d: null,
          channelTickerHitRate180d: null,
          channelTickerCount: 0,
          dayOfWeek: 6,
          isMonday: false,
          isFriday: false,
          dayOfMonth: 15,
          isMonthEnd: false,
          isMonthStart: false,
          spyReturn7d: null,
          spyRealizedVol20d: null,
          channelIsNew: true,
          tickerIsNew: true,
          channelSampleSize: 0,
          featuresBuiltAt: new Date().toISOString(),
        };
      },
      savePredictionFeatures: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test-errors',
      workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(dailyFeatureBuildWorkflow, {
        args: ['2024-06-15'],
        taskQueue: 'test-errors',
        workflowId: 'test-feature-build-errors',
      })
    );

    expect(result.mentionsProcessed).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('mention 2');
    expect(callCount).toBe(3); // All attempted
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/dailyFeatureBuild.test.ts`
Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/workflows/dailyFeatureBuild.ts`:

```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type * as activities from '../activities/features.js';

const featureActivities = proxyActivities<typeof activities>({
  startToCloseTimeout: '5 minutes',
});

export interface FeatureBuildReport {
  date: string;
  mentionsProcessed: number;
  errors: string[];
  skipped: boolean;
  skipReason?: string;
}

function isWeekend(dateStr: string): boolean {
  const date = new Date(dateStr + 'T12:00:00Z');
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Daily workflow to build/rebuild prediction features for all mentions.
 */
export async function dailyFeatureBuildWorkflow(date: string): Promise<FeatureBuildReport> {
  log.info('Starting daily feature build', { date });

  if (isWeekend(date)) {
    log.info('Skipping feature build (weekend)', { date });
    return {
      date,
      mentionsProcessed: 0,
      errors: [],
      skipped: true,
      skipReason: 'weekend',
    };
  }

  const mentionIds = await featureActivities.getMentionsForFeatureBuild();
  log.info('Found mentions for feature build', { count: mentionIds.length });

  let processed = 0;
  const errors: string[] = [];

  for (const mentionId of mentionIds) {
    try {
      const features = await featureActivities.buildPredictionFeatures(mentionId);
      await featureActivities.savePredictionFeatures(features);
      processed++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`mention ${mentionId}: ${msg}`);
      log.warn('Failed to build features for mention', { mentionId, error: msg });
    }
  }

  log.info('Feature build complete', { processed, errors: errors.length });

  return {
    date,
    mentionsProcessed: processed,
    errors,
    skipped: false,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/workflows/dailyFeatureBuild.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/dailyFeatureBuild.ts src/__tests__/workflows/dailyFeatureBuild.test.ts
git commit -m "feat(e5.8): add dailyFeatureBuildWorkflow"
```

---

### Task 17: Wire dailyFeatureBuildWorkflow into dailyPipeline

**Files:**
- Modify: `src/workflows/dailyPipeline.ts`
- Test: `src/__tests__/workflows/dailyPipeline.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/workflows/dailyPipeline.test.ts`:

```typescript
it('should run feature build as Phase 4', { timeout: 30000 }, async () => {
  const phases: string[] = [];

  const activities = {
    // ... existing mocks for phases 1-3
    getBaselineTickers: async () => ['SPY'],
    syncPricesForTicker: async () => ({ ticker: 'SPY', fetched: 1, startDate: '2024-06-14', endDate: '2024-06-14' }),
    detectDelistedTickers: async () => [],
    getValidatableWindowsForDate: async () => [],
    getAllChannels: async () => [],
    getActiveTickers: async () => [],
    getMentionsForFeatureBuild: async () => {
      phases.push('feature-build');
      return [];
    },
  };

  const worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'test-feature-phase',
    workflowsPath: new URL('../../../dist/workflows', import.meta.url).pathname,
    activities,
  });

  const result = await worker.runUntil(
    env.client.workflow.execute(dailyPipelineWorkflow, {
      args: ['2024-06-14'],
      taskQueue: 'test-feature-phase',
      workflowId: 'test-pipeline-feature-phase',
    })
  );

  expect(result.success).toBe(true);
  expect(result.featureBuild).not.toBeNull();
  expect(phases).toContain('feature-build');
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/workflows/dailyPipeline.test.ts -t "Phase 4"`
Expected: FAIL - featureBuild not in report

**Step 3: Write minimal implementation**

Modify `src/workflows/dailyPipeline.ts`:

```typescript
import { executeChild, log } from '@temporalio/workflow';
import { dailyPriceSyncWorkflow, type DailySyncResult } from './dailyPriceSync.js';
import { dailyValidationWorkflow, type ValidationReport } from './dailyValidation.js';
import { dailyAggregationsWorkflow, type AggregationsReport } from './dailyAggregations.js';
import { dailyFeatureBuildWorkflow, type FeatureBuildReport } from './dailyFeatureBuild.js';

// ... extractErrorMessage function unchanged ...

export interface DailyPipelineReport {
  date: string;
  priceSync: DailySyncResult | null;
  validation: ValidationReport | null;
  aggregations: AggregationsReport | null;
  featureBuild: FeatureBuildReport | null;  // NEW
  success: boolean;
  error?: string;
}

export async function dailyPipelineWorkflow(
  date: string
): Promise<DailyPipelineReport> {
  log.info('Starting daily pipeline', { date });

  const report: DailyPipelineReport = {
    date,
    priceSync: null,
    validation: null,
    aggregations: null,
    featureBuild: null,  // NEW
    success: false,
  };

  try {
    // Phase 1: Sync prices (E2.4)
    log.info('Phase 1: Price sync');
    report.priceSync = await executeChild(dailyPriceSyncWorkflow, {
      args: [date],
      workflowId: `daily-price-sync-${date}`,
    });

    // Skip remaining phases if price sync was skipped (weekend)
    if (report.priceSync.skipped) {
      log.info('Skipping remaining phases (price sync skipped)', { reason: report.priceSync.skipReason });
      report.success = true;
      return report;
    }

    // Phase 2: Validate mentions with mature windows (E3.5)
    log.info('Phase 2: Validation');
    report.validation = await executeChild(dailyValidationWorkflow, {
      args: [date],
      workflowId: `daily-validation-${date}`,
    });

    // Phase 3: Aggregations (E4.3)
    log.info('Phase 3: Aggregations');
    report.aggregations = await executeChild(dailyAggregationsWorkflow, {
      args: [date],
      workflowId: `daily-aggregations-${date}`,
    });

    // Phase 4: Feature Build (E5.8) - NEW
    log.info('Phase 4: Feature Build');
    report.featureBuild = await executeChild(dailyFeatureBuildWorkflow, {
      args: [date],
      workflowId: `daily-feature-build-${date}`,
    });

    report.success = true;
    log.info('Daily pipeline completed successfully', {
      priceSyncTickers: report.priceSync.tickerCount,
      validationMentions: report.validation.mentionsProcessed,
      aggregationsChannels: report.aggregations?.channelsProcessed ?? 0,
      aggregationsTickers: report.aggregations?.tickersProcessed ?? 0,
      featureBuildMentions: report.featureBuild?.mentionsProcessed ?? 0,
    });
  } catch (error) {
    const msg = extractErrorMessage(error);
    report.error = msg;
    log.error('Daily pipeline failed', { error: msg });
  }

  return report;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/workflows/dailyPipeline.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/dailyPipeline.ts src/__tests__/workflows/dailyPipeline.test.ts
git commit -m "feat(e5.8): wire dailyFeatureBuildWorkflow into dailyPipeline as Phase 4"
```

---

### Task 18: Register feature activities in worker

**Files:**
- Modify: `src/worker.ts`

**Step 1: Read current worker.ts**

Run: Check current imports and activity registration

**Step 2: Add feature activities**

Modify `src/worker.ts`:

```typescript
import * as featureActivities from './activities/features.js';

// In the Worker.create call, add to activities object:
const worker = await Worker.create({
  // ... existing config
  activities: {
    ...priceActivities,
    ...dbActivities,
    ...tickerActivities,
    ...aggregationActivities,
    ...featureActivities,  // NEW
  },
});
```

**Step 3: Commit**

```bash
git add src/worker.ts
git commit -m "feat(e5): register feature activities in worker"
```

---

### Task 19: Add exportTrainingDataset function

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { exportTrainingDataset } from '../../activities/features.js';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('exportTrainingDataset', () => {
  let db: Database.Database;
  let tempDir: string;

  beforeEach(() => {
    db = initDatabase(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-test-'));

    // Setup test data
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');

    // Insert feature row
    db.prepare(`
      INSERT INTO prediction_features (
        mention_id, ticker, channel_id, mention_date,
        hit_7d, hit_30d, mention_confidence, mention_sentiment,
        channel_is_new, ticker_is_new, channel_sample_size, features_built_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(1, 'AAPL', 'ch1', '2024-06-15', 1, 0, 0.8, 'bullish', 0, 0, 25);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true });
  });

  it('should export features to CSV', async () => {
    const outputPath = path.join(tempDir, 'features.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
    });

    expect(count).toBe(1);
    expect(fs.existsSync(outputPath)).toBe(true);

    const content = fs.readFileSync(outputPath, 'utf-8');
    expect(content).toContain('mention_id');
    expect(content).toContain('AAPL');
  });

  it('should filter by onlyComplete', async () => {
    // Add another feature row with null target
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(2, 'v1', 'NVDA', 'bearish', 0.7, '2024-06-16');
    db.prepare(`
      INSERT INTO prediction_features (
        mention_id, ticker, channel_id, mention_date,
        hit_7d, hit_30d, mention_confidence, mention_sentiment,
        channel_is_new, ticker_is_new, channel_sample_size, features_built_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(2, 'NVDA', 'ch1', '2024-06-16', null, null, 0.7, 'bearish', 1, 1, 0);

    const outputPath = path.join(tempDir, 'features-complete.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
      onlyComplete: true,
    });

    expect(count).toBe(1); // Only the one with hit_30d not null
  });

  it('should filter by date range', async () => {
    const outputPath = path.join(tempDir, 'features-range.csv');

    const count = await exportTrainingDataset({
      targetWindow: 30,
      outputPath,
      minDate: '2024-06-01',
      maxDate: '2024-06-14',
    });

    expect(count).toBe(0); // Our mention is on 2024-06-15
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "exportTrainingDataset"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
import * as fs from 'fs';

export interface ExportOptions {
  targetWindow: 7 | 30 | 90 | 180;
  outputPath: string;
  minDate?: string;
  maxDate?: string;
  onlyComplete?: boolean;
}

/**
 * Export prediction features to CSV for ML training.
 */
export async function exportTrainingDataset(options: ExportOptions): Promise<number> {
  const db = getDatabase();
  const targetColumn = `hit_${options.targetWindow}d`;

  const conditions: string[] = ['1=1'];
  const params: (string | number)[] = [];

  if (options.onlyComplete) {
    conditions.push(`${targetColumn} IS NOT NULL`);
  }
  if (options.minDate) {
    conditions.push('mention_date >= ?');
    params.push(options.minDate);
  }
  if (options.maxDate) {
    conditions.push('mention_date <= ?');
    params.push(options.maxDate);
  }

  const query = `
    SELECT * FROM prediction_features
    WHERE ${conditions.join(' AND ')}
    ORDER BY mention_date
  `;

  const rows = db.prepare(query).all(...params) as Record<string, unknown>[];

  if (rows.length === 0) {
    fs.writeFileSync(options.outputPath, '');
    return 0;
  }

  // Get column names from first row
  const columns = Object.keys(rows[0]);
  const header = columns.join(',');

  const lines = rows.map(row => {
    return columns.map(col => {
      const val = row[col];
      if (val === null || val === undefined) return '';
      if (typeof val === 'string' && (val.includes(',') || val.includes('"'))) {
        return `"${val.replace(/"/g, '""')}"`;
      }
      return String(val);
    }).join(',');
  });

  const csv = [header, ...lines].join('\n');
  fs.writeFileSync(options.outputPath, csv);

  return rows.length;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "exportTrainingDataset"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.9): add exportTrainingDataset for ML training export"
```

---

## Phase 7: Integration Tests

### Task 20: Add feature engineering integration tests

**Files:**
- Create: `src/__tests__/integration/features.integration.test.ts`

**Step 1: Write integration test**

Create `src/__tests__/integration/features.integration.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { initDatabase } from '../../lib/db.js';
import {
  buildPredictionFeatures,
  savePredictionFeatures,
  getChannelFeaturesForPrediction,
  getTickerFeaturesForPrediction,
  getChannelTickerCrossFeatures,
} from '../../activities/features.js';

describe('Feature Engineering Integration', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');

    // Setup comprehensive test data
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');

    // Insert 30 historical mentions with outcomes (for established channel)
    for (let i = 0; i < 30; i++) {
      const mentionDate = `2024-03-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, mentionDate);
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, i % 2, 0.05, 'validated', mentionDate, mentionDate);
    }

    // Insert current mention to build features for
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(100, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');

    // Insert channel features (day before)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Insert ticker aggregations (day before)
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    // Insert SPY prices
    for (let i = 0; i < 25; i++) {
      const date = `2024-06-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', date, 500 + i);
    }
  });

  afterEach(() => {
    db.close();
  });

  it('should build complete features with no look-ahead bias', async () => {
    const features = await buildPredictionFeatures(100);

    // Verify core identifiers
    expect(features.mentionId).toBe(100);
    expect(features.mentionDate).toBe('2024-06-15');

    // Verify channel features are from day before (June 14)
    expect(features.channelAccuracy30d).toBe(0.60);

    // Verify ticker features are from day before
    expect(features.tickerBullishRatio30d).toBe(0.70);

    // Verify cross features use only mature outcomes
    expect(features.channelTickerCount).toBe(30);
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.50, 2); // 15/30

    // Verify cold-start flag (30 outcomes >= 20 threshold)
    expect(features.channelIsNew).toBe(false);
    expect(features.channelSampleSize).toBe(30);
  });

  it('should save and reload features correctly', async () => {
    const features = await buildPredictionFeatures(100);
    await savePredictionFeatures(features);

    // Reload from database
    const row = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 100`).get() as any;

    expect(row.ticker).toBe('AAPL');
    expect(row.channel_accuracy_30d).toBe(0.60);
    expect(row.channel_is_new).toBe(0);
    expect(row.channel_sample_size).toBe(30);
  });

  it('should handle cold-start channels correctly', async () => {
    // Create new channel with no history
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch-new', 'New Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v-new', 'ch-new', 'New Video', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(200, 'v-new', 'NVDA', 'bearish', 0.7, '2024-06-15');

    const features = await buildPredictionFeatures(200);

    expect(features.channelIsNew).toBe(true);
    expect(features.channelSampleSize).toBe(0);
    // Should use population priors
    expect(features.channelAccuracy30d).toBeCloseTo(0.60, 2); // From ch1's data
  });
});
```

**Step 2: Run integration test**

Run: `npm test -- src/__tests__/integration/features.integration.test.ts`
Expected: PASS

**Step 3: Commit**

```bash
git add src/__tests__/integration/features.integration.test.ts
git commit -m "test(e5): add feature engineering integration tests"
```

---

### Task 21: Run full test suite

**Step 1: Run all tests**

Run: `npm test`
Expected: All tests pass (400+ tests)

**Step 2: Commit if any fixes needed**

---

## Summary

| Task | Description | Commit Message |
|------|-------------|----------------|
| 1 | prediction_features schema | `feat(e5.1): add prediction_features table schema` |
| 2 | getTemporalFeatures | `feat(e5.5): add getTemporalFeatures utility` |
| 3 | calculateDailyReturns, standardDeviation | `feat(e5.6): add calculateDailyReturns and standardDeviation utilities` |
| 4 | getPriceRange | `feat(e5.6): add getPriceRange activity for date range queries` |
| 5 | getChannelPopulationStats | `feat(e5.2): add getChannelPopulationStats for cold-start priors` |
| 6 | getTickerPopulationStats | `feat(e5.3): add getTickerPopulationStats for cold-start priors` |
| 7 | getChannelFeaturesForPrediction | `feat(e5.2): add getChannelFeaturesForPrediction with staleness check` |
| 8 | getTickerFeaturesForPrediction | `feat(e5.3): add getTickerFeaturesForPrediction with population priors` |
| 9 | getChannelTickerCrossFeatures | `feat(e5.4): add getChannelTickerCrossFeatures with maturity filter` |
| 10 | getMarketContextFeatures | `feat(e5.6): add getMarketContextFeatures with SPY return and volatility` |
| 11 | getMentionForFeatures | `feat(e5.8): add getMentionForFeatures query` |
| 12 | getOutcomesForMention | `feat(e5.8): add getOutcomesForMention query` |
| 13 | buildPredictionFeatures | `feat(e5.8): add buildPredictionFeatures to assemble complete feature row` |
| 14 | savePredictionFeatures | `feat(e5.8): add savePredictionFeatures with upsert` |
| 15 | getMentionsForFeatureBuild | `feat(e5.8): add getMentionsForFeatureBuild query` |
| 16 | dailyFeatureBuildWorkflow | `feat(e5.8): add dailyFeatureBuildWorkflow` |
| 17 | Wire into dailyPipeline | `feat(e5.8): wire dailyFeatureBuildWorkflow into dailyPipeline as Phase 4` |
| 18 | Register activities in worker | `feat(e5): register feature activities in worker` |
| 19 | exportTrainingDataset | `feat(e5.9): add exportTrainingDataset for ML training export` |
| 20 | Integration tests | `test(e5): add feature engineering integration tests` |
| 21 | Full test suite | (verification only) |

**Total: 21 tasks, ~20 commits**
