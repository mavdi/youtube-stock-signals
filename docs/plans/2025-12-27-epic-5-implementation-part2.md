# Epic 5: Implementation Plan (Part 2)

## Phase 4: Feature Lookups

### Task 7: Add getChannelFeaturesForPrediction activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getChannelFeaturesForPrediction } from '../../activities/features.js';

describe('getChannelFeaturesForPrediction', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    // Insert a channel
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
  });

  afterEach(() => {
    db.close();
  });

  it('should use snapshot from day before mention', async () => {
    // Insert snapshots for June 13, 14, 15
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-13', 0.50, 0.55, 0.52, 0.03, 1.1, 0.60);
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-15', 0.60, 0.65, 0.62, 0.03, 1.3, 0.70);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use June 14 (day before), NOT June 15
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelAccuracyTrend).toBe(0.02);
  });

  it('should fallback to most recent within staleness window', async () => {
    // Only snapshot from 3 days ago
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-11', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use June 11 (within 7-day window)
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelIsNew).toBe(true); // No outcomes yet
  });

  it('should return population priors for stale data', async () => {
    // Snapshot from 10 days ago (beyond 7-day window)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-01', 0.80, 0.85, 0.82, 0.03, 1.5, 0.75);

    // Add another channel with recent data for population stats
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch2', 'Other Channel');
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch2', '2024-06-14', 0.50, 0.50, 0.50, 0.0, 1.0, 0.50);

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    // Should use population average (0.50), not stale 85%
    expect(features.channelAccuracy30d).toBeCloseTo(0.50, 2);
    expect(features.channelIsNew).toBe(true);
  });

  it('should set channelIsNew=false when sample size >= 20', async () => {
    // Insert snapshot
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Insert video and 25 mature outcomes
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-01-01');
    for (let i = 0; i < 25; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    const features = await getChannelFeaturesForPrediction('ch1', '2024-06-15');

    expect(features.channelIsNew).toBe(false);
    expect(features.channelSampleSize).toBe(25);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelFeaturesForPrediction"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
const MAX_FEATURE_AGE_DAYS = 7;
const MIN_PREDICTIONS_FOR_ESTABLISHED = 20;

export interface ChannelPredictionFeatures {
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;
  channelIsNew: boolean;
  channelSampleSize: number;
}

/**
 * Get channel features as of the day BEFORE the mention (no look-ahead).
 * Returns population priors if no recent snapshot exists.
 */
export async function getChannelFeaturesForPrediction(
  channelId: string,
  mentionDate: string
): Promise<ChannelPredictionFeatures> {
  const db = getDatabase();

  // Look up features from day BEFORE mention
  const lookupDate = subtractDays(mentionDate, 1);
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

  // Find closest available snapshot within staleness window
  const row = db.prepare(`
    SELECT
      accuracy_7d, accuracy_30d, accuracy_90d,
      accuracy_trend, velocity_trend, avg_confidence_30d,
      videos_30d, unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ?
      AND date <= ?
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `).get(channelId, lookupDate, minDate) as {
    accuracy_7d: number | null;
    accuracy_30d: number | null;
    accuracy_90d: number | null;
    accuracy_trend: number | null;
    velocity_trend: number | null;
    avg_confidence_30d: number | null;
    videos_30d: number | null;
    unique_tickers_30d: number | null;
  } | undefined;

  // Get sample size for this channel (mature 30d outcomes only)
  const sampleInfo = db.prepare(`
    SELECT COUNT(*) as total
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = 30
      AND date(o.mention_date, '+30 days') <= ?
  `).get(channelId, lookupDate) as { total: number };

  const sampleSize = sampleInfo?.total ?? 0;
  const isNew = !row || sampleSize < MIN_PREDICTIONS_FOR_ESTABLISHED;

  // If no recent snapshot, use population priors
  if (!row) {
    const pop = await getChannelPopulationStats();
    return {
      channelAccuracy7d: pop.avgAccuracy30d,
      channelAccuracy30d: pop.avgAccuracy30d,
      channelAccuracy90d: pop.avgAccuracy30d,
      channelAccuracyTrend: 0,
      channelVelocityTrend: pop.avgVelocityTrend,
      channelAvgConfidence30d: pop.avgConfidence30d,
      channelVideos30d: 0,
      channelUniqueTickers30d: 0,
      channelIsNew: true,
      channelSampleSize: 0,
    };
  }

  return {
    channelAccuracy7d: row.accuracy_7d,
    channelAccuracy30d: row.accuracy_30d,
    channelAccuracy90d: row.accuracy_90d,
    channelAccuracyTrend: row.accuracy_trend,
    channelVelocityTrend: row.velocity_trend,
    channelAvgConfidence30d: row.avg_confidence_30d,
    channelVideos30d: row.videos_30d,
    channelUniqueTickers30d: row.unique_tickers_30d,
    channelIsNew: isNew,
    channelSampleSize: sampleSize,
  };
}

function subtractDays(dateStr: string, days: number): string {
  const date = new Date(dateStr + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().split('T')[0];
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelFeaturesForPrediction"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.2): add getChannelFeaturesForPrediction with staleness check"
```

---

### Task 8: Add getTickerFeaturesForPrediction activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getTickerFeaturesForPrediction } from '../../activities/features.js';

describe('getTickerFeaturesForPrediction', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should use snapshot from day before mention', async () => {
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-15', 0.80, 3.0, 0.75, 0.60, 10);

    const features = await getTickerFeaturesForPrediction('AAPL', '2024-06-15');

    // Should use June 14, not June 15
    expect(features.tickerBullishRatio30d).toBe(0.70);
    expect(features.tickerMentionVelocity7d).toBe(2.5);
    expect(features.tickerIsNew).toBe(false);
  });

  it('should return population priors for unknown ticker', async () => {
    // Add some data for population stats
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.60, 2.0, 0.60, 0.50, 5);

    const features = await getTickerFeaturesForPrediction('UNKNOWN', '2024-06-15');

    expect(features.tickerIsNew).toBe(true);
    expect(features.tickerBullishRatio30d).toBeCloseTo(0.60, 2);
  });

  it('should return population priors for stale data', async () => {
    // Snapshot from 10 days ago
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-01', 0.90, 5.0, 0.90, 0.80, 20);

    // Another ticker for population stats
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('NVDA', '2024-06-14', 0.50, 1.0, 0.50, 0.50, 5);

    const features = await getTickerFeaturesForPrediction('AAPL', '2024-06-15');

    expect(features.tickerIsNew).toBe(true);
    expect(features.tickerBullishRatio30d).toBeCloseTo(0.50, 2);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getTickerFeaturesForPrediction"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
export interface TickerPredictionFeatures {
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;
  tickerIsNew: boolean;
}

/**
 * Get ticker features as of the day BEFORE the mention (no look-ahead).
 * Returns population priors if no recent snapshot exists.
 */
export async function getTickerFeaturesForPrediction(
  ticker: string,
  mentionDate: string
): Promise<TickerPredictionFeatures> {
  const db = getDatabase();

  const lookupDate = subtractDays(mentionDate, 1);
  const minDate = subtractDays(lookupDate, MAX_FEATURE_AGE_DAYS);

  const row = db.prepare(`
    SELECT
      bullish_ratio_30d, mention_velocity_7d,
      weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d
    FROM ticker_aggregations
    WHERE ticker = ?
      AND date <= ?
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `).get(ticker.toUpperCase(), lookupDate, minDate) as {
    bullish_ratio_30d: number | null;
    mention_velocity_7d: number | null;
    weighted_avg_confidence_30d: number | null;
    hit_rate_30d: number | null;
    unique_channels_30d: number | null;
  } | undefined;

  if (!row) {
    const pop = await getTickerPopulationStats();
    return {
      tickerBullishRatio30d: pop.avgBullishRatio30d,
      tickerMentionVelocity7d: pop.avgMentionVelocity7d,
      tickerWeightedConfidence30d: pop.avgWeightedConfidence30d,
      tickerHitRate30d: pop.avgHitRate30d,
      tickerUniqueChannels30d: 0,
      tickerIsNew: true,
    };
  }

  return {
    tickerBullishRatio30d: row.bullish_ratio_30d,
    tickerMentionVelocity7d: row.mention_velocity_7d,
    tickerWeightedConfidence30d: row.weighted_avg_confidence_30d,
    tickerHitRate30d: row.hit_rate_30d,
    tickerUniqueChannels30d: row.unique_channels_30d,
    tickerIsNew: false,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getTickerFeaturesForPrediction"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.3): add getTickerFeaturesForPrediction with population priors"
```

---

### Task 9: Add getChannelTickerCrossFeatures activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getChannelTickerCrossFeatures } from '../../activities/features.js';

describe('getChannelTickerCrossFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-01-01');
  });

  afterEach(() => {
    db.close();
  });

  it('should calculate hit rates per window with sufficient samples', async () => {
    // Insert 25 mentions with outcomes
    for (let i = 0; i < 25; i++) {
      const mentionDate = `2024-03-${String(i + 1).padStart(2, '0')}`;
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, mentionDate);

      // 7d: 20 hits (80%)
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 7, i < 20 ? 1 : 0, 0.05, 'validated', mentionDate, mentionDate);

      // 30d: 15 hits (60%)
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, i < 15 ? 1 : 0, 0.05, 'validated', mentionDate, mentionDate);
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerHitRate7d).toBeCloseTo(0.80, 2);
    expect(features.channelTickerHitRate30d).toBeCloseTo(0.60, 2);
    expect(features.channelTickerCount).toBe(25);
  });

  it('should return null for windows with insufficient samples', async () => {
    // Only 10 mentions
    for (let i = 0; i < 10; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerHitRate30d).toBeNull(); // < 20 samples
    expect(features.channelTickerCount).toBe(10);
  });

  it('should only count mature outcomes', async () => {
    // 20 mature outcomes (from March)
    for (let i = 0; i < 20; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-03-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-03-01', '2024-03-31');
    }

    // 10 immature outcomes (from June - not mature by June 15)
    for (let i = 20; i < 30; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 0, 0.05, 'validated', '2024-06-01', '2024-07-01');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    // Should only count the 20 mature outcomes
    expect(features.channelTickerCount).toBe(20);
    expect(features.channelTickerHitRate30d).toBeCloseTo(1.0, 2); // 20/20
  });

  it('should not count outcomes from after asOfDate', async () => {
    // Outcomes with mention_date AFTER asOfDate
    for (let i = 0; i < 25; i++) {
      db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(i + 1, 'v1', 'AAPL', 'bullish', 0.8, '2024-07-01');
      db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(i + 1, 30, 1, 0.05, 'validated', '2024-07-01', '2024-07-31');
    }

    const features = await getChannelTickerCrossFeatures('ch1', 'AAPL', '2024-06-15');

    expect(features.channelTickerCount).toBe(0);
    expect(features.channelTickerHitRate30d).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelTickerCrossFeatures"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
const MIN_PREDICTIONS_FOR_ACCURACY = 20;

export interface ChannelTickerCrossFeatures {
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
  channelTickerCount: number;
}

/**
 * Get cross features for a specific channel+ticker combination.
 * Applies maturity filter: only counts outcomes where mention_date + window_days <= asOfDate.
 */
export async function getChannelTickerCrossFeatures(
  channelId: string,
  ticker: string,
  asOfDate: string
): Promise<ChannelTickerCrossFeatures> {
  const db = getDatabase();

  // Get counts and hits for all windows with maturity filter
  const results = db.prepare(`
    SELECT
      o.window_days,
      COUNT(*) as count,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND UPPER(m.ticker) = UPPER(?)
      AND o.mention_date < ?
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
    GROUP BY o.window_days
  `).all(channelId, ticker, asOfDate, asOfDate) as Array<{
    window_days: number;
    count: number;
    hits: number;
  }>;

  const byWindow = new Map(results.map(r => [r.window_days, r]));

  function getHitRate(windowDays: number): number | null {
    const data = byWindow.get(windowDays);
    if (!data || data.count < MIN_PREDICTIONS_FOR_ACCURACY) return null;
    return data.hits / data.count;
  }

  const totalCount = results.reduce((sum, r) => sum + r.count, 0);

  return {
    channelTickerHitRate7d: getHitRate(7),
    channelTickerHitRate30d: getHitRate(30),
    channelTickerHitRate90d: getHitRate(90),
    channelTickerHitRate180d: getHitRate(180),
    channelTickerCount: totalCount,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getChannelTickerCrossFeatures"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.4): add getChannelTickerCrossFeatures with maturity filter"
```

---

### Task 10: Add getMarketContextFeatures activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getMarketContextFeatures } from '../../activities/features.js';

describe('getMarketContextFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should calculate SPY 7-day return', async () => {
    // Insert SPY prices
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-07', 500);
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-14', 510);

    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyReturn7d).toBeCloseTo(0.02, 4); // (510-500)/500 = 2%
  });

  it('should calculate SPY realized volatility', async () => {
    // Insert 25 days of SPY prices
    const basePrice = 500;
    for (let i = 0; i < 25; i++) {
      const date = `2024-05-${String(21 + i).padStart(2, '0')}`.replace('2024-05-32', '2024-06-01').replace('2024-05-33', '2024-06-02'); // Simplified
      const price = basePrice + (i % 2 === 0 ? 5 : -5); // Alternating +/- 1%
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', `2024-06-${String(i + 1).padStart(2, '0')}`, price);
    }

    const features = await getMarketContextFeatures('2024-06-25');

    expect(features.spyRealizedVol20d).toBeGreaterThan(0);
    expect(features.spyRealizedVol20d).toBeLessThan(0.5); // Should be annualized
  });

  it('should return null with insufficient prices for volatility', async () => {
    // Only 5 prices
    for (let i = 0; i < 5; i++) {
      db.prepare(`
        INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
        VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
      `).run('SPY', `2024-06-${String(10 + i).padStart(2, '0')}`, 500);
    }

    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyRealizedVol20d).toBeNull();
  });

  it('should return null for SPY return with missing prices', async () => {
    // No SPY prices
    const features = await getMarketContextFeatures('2024-06-15');

    expect(features.spyReturn7d).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMarketContextFeatures"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
import { getPriceAt, getPriceRange } from './prices.js';
import { calculateDailyReturns, standardDeviation } from '../lib/features.js';

const MIN_PRICES_FOR_VOLATILITY = 15;

export interface MarketContextFeatures {
  spyReturn7d: number | null;
  spyRealizedVol20d: number | null;
}

/**
 * Get market context features (SPY return and volatility) as of day before mention.
 */
export async function getMarketContextFeatures(
  mentionDate: string
): Promise<MarketContextFeatures> {
  const lookupDate = subtractDays(mentionDate, 1);
  const lookback7d = subtractDays(mentionDate, 8);
  const lookback21d = subtractDays(mentionDate, 22);

  // SPY 7-day return
  const spyPrior = await getPriceAt('SPY', lookback7d);
  const spyCurrent = await getPriceAt('SPY', lookupDate);

  const spyReturn7d = (spyPrior && spyCurrent)
    ? (spyCurrent.price - spyPrior.price) / spyPrior.price
    : null;

  // SPY realized volatility (20-day)
  const spyPrices = await getPriceRange('SPY', lookback21d, lookupDate);

  let spyRealizedVol20d: number | null = null;
  if (spyPrices.length >= MIN_PRICES_FOR_VOLATILITY) {
    const adjCloses = spyPrices.map(p => p.adjClose);
    const returns = calculateDailyReturns(adjCloses);
    const stdDev = standardDeviation(returns);
    spyRealizedVol20d = stdDev * Math.sqrt(252); // Annualize
  }

  return {
    spyReturn7d,
    spyRealizedVol20d,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMarketContextFeatures"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.6): add getMarketContextFeatures with SPY return and volatility"
```

---

*Continued in Part 3...*
