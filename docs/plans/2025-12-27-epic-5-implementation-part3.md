# Epic 5: Implementation Plan (Part 3)

## Phase 5: Feature Building

### Task 11: Add getMentionForFeatures query

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getMentionForFeatures } from '../../activities/features.js';

describe('getMentionForFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return mention with channel_id and mention_date', async () => {
    const mention = await getMentionForFeatures(1);

    expect(mention).not.toBeNull();
    expect(mention!.mentionId).toBe(1);
    expect(mention!.ticker).toBe('AAPL');
    expect(mention!.channelId).toBe('ch1');
    expect(mention!.mentionDate).toBe('2024-06-15');
    expect(mention!.sentiment).toBe('bullish');
    expect(mention!.confidence).toBe(0.85);
  });

  it('should return null for non-existent mention', async () => {
    const mention = await getMentionForFeatures(999);
    expect(mention).toBeNull();
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMentionForFeatures"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
export interface MentionForFeatures {
  mentionId: number;
  ticker: string;
  channelId: string;
  mentionDate: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
}

/**
 * Get mention details needed for feature building.
 */
export async function getMentionForFeatures(mentionId: number): Promise<MentionForFeatures | null> {
  const db = getDatabase();

  const row = db.prepare(`
    SELECT
      m.id as mentionId,
      m.ticker,
      v.channel_id as channelId,
      m.mention_date as mentionDate,
      m.sentiment,
      m.confidence
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE m.id = ?
  `).get(mentionId) as {
    mentionId: number;
    ticker: string;
    channelId: string;
    mentionDate: string;
    sentiment: 'bullish' | 'bearish';
    confidence: number;
  } | undefined;

  return row ?? null;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMentionForFeatures"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.8): add getMentionForFeatures query"
```

---

### Task 12: Add getOutcomesForMention query

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getOutcomesForMention } from '../../activities/features.js';

describe('getOutcomesForMention', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return all outcomes for a mention', async () => {
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 7, 1, 0.05, 'validated', '2024-06-15', '2024-06-22');
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 30, 0, 0.05, 'validated', '2024-06-15', '2024-07-15');

    const outcomes = await getOutcomesForMention(1);

    expect(outcomes).toHaveLength(2);
    expect(outcomes.find(o => o.windowDays === 7)?.hit).toBe(1);
    expect(outcomes.find(o => o.windowDays === 30)?.hit).toBe(0);
  });

  it('should return empty array for mention with no outcomes', async () => {
    const outcomes = await getOutcomesForMention(1);
    expect(outcomes).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getOutcomesForMention"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
export interface OutcomeForFeatures {
  windowDays: number;
  hit: number;
}

/**
 * Get outcomes for a mention (for populating targets).
 */
export async function getOutcomesForMention(mentionId: number): Promise<OutcomeForFeatures[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT window_days as windowDays, hit
    FROM outcomes
    WHERE mention_id = ?
  `).all(mentionId) as OutcomeForFeatures[];

  return rows;
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getOutcomesForMention"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.8): add getOutcomesForMention query"
```

---

### Task 13: Add buildPredictionFeatures activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { buildPredictionFeatures } from '../../activities/features.js';

describe('buildPredictionFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');

    // Setup channel, video, mention
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test Channel');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test Video', '2024-06-15T10:00:00Z');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.85, '2024-06-15');

    // Setup channel features (day before)
    db.prepare(`
      INSERT INTO channel_features (channel_id, date, accuracy_7d, accuracy_30d, accuracy_90d, accuracy_trend, velocity_trend, avg_confidence_30d, videos_7d, videos_30d, unique_tickers_7d, unique_tickers_30d)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, 20, 3, 10)
    `).run('ch1', '2024-06-14', 0.55, 0.60, 0.58, 0.02, 1.2, 0.65);

    // Setup ticker aggregations (day before)
    db.prepare(`
      INSERT INTO ticker_aggregations (ticker, date, bullish_ratio_30d, mention_velocity_7d, weighted_avg_confidence_30d, hit_rate_30d, unique_channels_30d, mention_count_7d, mention_count_30d, unique_channels_7d)
      VALUES (?, ?, ?, ?, ?, ?, ?, 5, 20, 3)
    `).run('AAPL', '2024-06-14', 0.70, 2.5, 0.65, 0.55, 8);

    // Setup SPY prices for market context
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-07', 500);
    db.prepare(`
      INSERT INTO prices (ticker, date, open, high, low, close, volume, adj_open, adj_high, adj_low, adj_close, adj_volume, fetched_at)
      VALUES (?, ?, 100, 105, 99, 100, 1000000, 100, 105, 99, ?, 1000000, datetime('now'))
    `).run('SPY', '2024-06-14', 510);
  });

  afterEach(() => {
    db.close();
  });

  it('should build complete feature row', async () => {
    const features = await buildPredictionFeatures(1);

    // Core identifiers
    expect(features.mentionId).toBe(1);
    expect(features.ticker).toBe('AAPL');
    expect(features.channelId).toBe('ch1');
    expect(features.mentionDate).toBe('2024-06-15');

    // Channel features (from day before)
    expect(features.channelAccuracy30d).toBe(0.60);
    expect(features.channelAccuracyTrend).toBe(0.02);

    // Ticker features (from day before)
    expect(features.tickerBullishRatio30d).toBe(0.70);

    // Mention features
    expect(features.mentionConfidence).toBe(0.85);
    expect(features.mentionSentiment).toBe('bullish');

    // Temporal features (June 15, 2024 is a Saturday)
    expect(features.dayOfWeek).toBe(6);
    expect(features.isMonday).toBe(false);
    expect(features.isFriday).toBe(false);

    // Market context
    expect(features.spyReturn7d).toBeCloseTo(0.02, 4);

    // Cold-start
    expect(features.channelIsNew).toBe(true); // No outcomes yet
    expect(features.tickerIsNew).toBe(false);

    // Targets (no outcomes yet)
    expect(features.hit7d).toBeNull();
    expect(features.hit30d).toBeNull();

    // Metadata
    expect(features.featuresBuiltAt).toBeDefined();
  });

  it('should include outcomes as targets when available', async () => {
    // Add outcomes
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 7, 1, 0.05, 'validated', '2024-06-15', '2024-06-22');
    db.prepare(`INSERT INTO outcomes (mention_id, window_days, hit, threshold_used, status, mention_date, window_date, scored_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(1, 30, 0, 0.05, 'validated', '2024-06-15', '2024-07-15');

    const features = await buildPredictionFeatures(1);

    expect(features.hit7d).toBe(1);
    expect(features.hit30d).toBe(0);
    expect(features.hit90d).toBeNull();
    expect(features.hit180d).toBeNull();
  });

  it('should throw for non-existent mention', async () => {
    await expect(buildPredictionFeatures(999)).rejects.toThrow('Mention 999 not found');
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "buildPredictionFeatures"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
import { getTemporalFeatures } from '../lib/features.js';

export interface PredictionFeatures {
  mentionId: number;
  ticker: string;
  channelId: string;
  mentionDate: string;

  // Targets
  hit7d: number | null;
  hit30d: number | null;
  hit90d: number | null;
  hit180d: number | null;

  // Channel features
  channelAccuracy7d: number | null;
  channelAccuracy30d: number | null;
  channelAccuracy90d: number | null;
  channelAccuracyTrend: number | null;
  channelVelocityTrend: number | null;
  channelAvgConfidence30d: number | null;
  channelVideos30d: number | null;
  channelUniqueTickers30d: number | null;

  // Ticker features
  tickerBullishRatio30d: number | null;
  tickerMentionVelocity7d: number | null;
  tickerWeightedConfidence30d: number | null;
  tickerHitRate30d: number | null;
  tickerUniqueChannels30d: number | null;

  // Mention features
  mentionConfidence: number;
  mentionSentiment: 'bullish' | 'bearish';

  // Cross features
  channelTickerHitRate7d: number | null;
  channelTickerHitRate30d: number | null;
  channelTickerHitRate90d: number | null;
  channelTickerHitRate180d: number | null;
  channelTickerCount: number;

  // Temporal features
  dayOfWeek: number;
  isMonday: boolean;
  isFriday: boolean;
  dayOfMonth: number;
  isMonthEnd: boolean;
  isMonthStart: boolean;

  // Market context
  spyReturn7d: number | null;
  spyRealizedVol20d: number | null;

  // Cold-start indicators
  channelIsNew: boolean;
  tickerIsNew: boolean;
  channelSampleSize: number;

  // Metadata
  featuresBuiltAt: string;
}

/**
 * Build complete feature row for a mention.
 */
export async function buildPredictionFeatures(mentionId: number): Promise<PredictionFeatures> {
  const mention = await getMentionForFeatures(mentionId);
  if (!mention) {
    throw new Error(`Mention ${mentionId} not found`);
  }

  const outcomes = await getOutcomesForMention(mentionId);
  const outcomeMap = new Map(outcomes.map(o => [o.windowDays, o.hit]));

  const channelFeatures = await getChannelFeaturesForPrediction(mention.channelId, mention.mentionDate);
  const tickerFeatures = await getTickerFeaturesForPrediction(mention.ticker, mention.mentionDate);
  const crossFeatures = await getChannelTickerCrossFeatures(mention.channelId, mention.ticker, mention.mentionDate);
  const temporalFeatures = getTemporalFeatures(mention.mentionDate);
  const marketFeatures = await getMarketContextFeatures(mention.mentionDate);

  return {
    mentionId: mention.mentionId,
    ticker: mention.ticker,
    channelId: mention.channelId,
    mentionDate: mention.mentionDate,

    // Targets
    hit7d: outcomeMap.get(7) ?? null,
    hit30d: outcomeMap.get(30) ?? null,
    hit90d: outcomeMap.get(90) ?? null,
    hit180d: outcomeMap.get(180) ?? null,

    // Channel features
    channelAccuracy7d: channelFeatures.channelAccuracy7d,
    channelAccuracy30d: channelFeatures.channelAccuracy30d,
    channelAccuracy90d: channelFeatures.channelAccuracy90d,
    channelAccuracyTrend: channelFeatures.channelAccuracyTrend,
    channelVelocityTrend: channelFeatures.channelVelocityTrend,
    channelAvgConfidence30d: channelFeatures.channelAvgConfidence30d,
    channelVideos30d: channelFeatures.channelVideos30d,
    channelUniqueTickers30d: channelFeatures.channelUniqueTickers30d,

    // Ticker features
    tickerBullishRatio30d: tickerFeatures.tickerBullishRatio30d,
    tickerMentionVelocity7d: tickerFeatures.tickerMentionVelocity7d,
    tickerWeightedConfidence30d: tickerFeatures.tickerWeightedConfidence30d,
    tickerHitRate30d: tickerFeatures.tickerHitRate30d,
    tickerUniqueChannels30d: tickerFeatures.tickerUniqueChannels30d,

    // Mention features
    mentionConfidence: mention.confidence,
    mentionSentiment: mention.sentiment,

    // Cross features
    channelTickerHitRate7d: crossFeatures.channelTickerHitRate7d,
    channelTickerHitRate30d: crossFeatures.channelTickerHitRate30d,
    channelTickerHitRate90d: crossFeatures.channelTickerHitRate90d,
    channelTickerHitRate180d: crossFeatures.channelTickerHitRate180d,
    channelTickerCount: crossFeatures.channelTickerCount,

    // Temporal features
    dayOfWeek: temporalFeatures.dayOfWeek,
    isMonday: temporalFeatures.isMonday,
    isFriday: temporalFeatures.isFriday,
    dayOfMonth: temporalFeatures.dayOfMonth,
    isMonthEnd: temporalFeatures.isMonthEnd,
    isMonthStart: temporalFeatures.isMonthStart,

    // Market context
    spyReturn7d: marketFeatures.spyReturn7d,
    spyRealizedVol20d: marketFeatures.spyRealizedVol20d,

    // Cold-start indicators
    channelIsNew: channelFeatures.channelIsNew,
    tickerIsNew: tickerFeatures.tickerIsNew,
    channelSampleSize: channelFeatures.channelSampleSize,

    // Metadata
    featuresBuiltAt: new Date().toISOString(),
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "buildPredictionFeatures"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.8): add buildPredictionFeatures to assemble complete feature row"
```

---

### Task 14: Add savePredictionFeatures activity

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { savePredictionFeatures, type PredictionFeatures } from '../../activities/features.js';

describe('savePredictionFeatures', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  const sampleFeatures: PredictionFeatures = {
    mentionId: 1,
    ticker: 'AAPL',
    channelId: 'ch1',
    mentionDate: '2024-06-15',
    hit7d: 1,
    hit30d: null,
    hit90d: null,
    hit180d: null,
    channelAccuracy7d: 0.55,
    channelAccuracy30d: 0.60,
    channelAccuracy90d: 0.58,
    channelAccuracyTrend: 0.02,
    channelVelocityTrend: 1.2,
    channelAvgConfidence30d: 0.65,
    channelVideos30d: 20,
    channelUniqueTickers30d: 10,
    tickerBullishRatio30d: 0.70,
    tickerMentionVelocity7d: 2.5,
    tickerWeightedConfidence30d: 0.65,
    tickerHitRate30d: 0.55,
    tickerUniqueChannels30d: 8,
    mentionConfidence: 0.85,
    mentionSentiment: 'bullish',
    channelTickerHitRate7d: null,
    channelTickerHitRate30d: null,
    channelTickerHitRate90d: null,
    channelTickerHitRate180d: null,
    channelTickerCount: 5,
    dayOfWeek: 6,
    isMonday: false,
    isFriday: false,
    dayOfMonth: 15,
    isMonthEnd: false,
    isMonthStart: false,
    spyReturn7d: 0.02,
    spyRealizedVol20d: 0.15,
    channelIsNew: true,
    tickerIsNew: false,
    channelSampleSize: 10,
    featuresBuiltAt: '2024-06-15T12:00:00Z',
  };

  it('should insert new feature row', async () => {
    await savePredictionFeatures(sampleFeatures);

    const row = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 1`).get() as any;

    expect(row).not.toBeNull();
    expect(row.ticker).toBe('AAPL');
    expect(row.channel_accuracy_30d).toBe(0.60);
    expect(row.hit_7d).toBe(1);
    expect(row.hit_30d).toBeNull();
  });

  it('should upsert existing feature row', async () => {
    await savePredictionFeatures(sampleFeatures);

    const updated = { ...sampleFeatures, hit30d: 0, channelAccuracy30d: 0.65 };
    await savePredictionFeatures(updated);

    const rows = db.prepare(`SELECT * FROM prediction_features WHERE mention_id = 1`).all();
    expect(rows).toHaveLength(1);

    const row = rows[0] as any;
    expect(row.hit_30d).toBe(0);
    expect(row.channel_accuracy_30d).toBe(0.65);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "savePredictionFeatures"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
/**
 * Save or update prediction features.
 */
export async function savePredictionFeatures(features: PredictionFeatures): Promise<void> {
  const db = getDatabase();

  db.prepare(`
    INSERT INTO prediction_features (
      mention_id, ticker, channel_id, mention_date,
      hit_7d, hit_30d, hit_90d, hit_180d,
      channel_accuracy_7d, channel_accuracy_30d, channel_accuracy_90d,
      channel_accuracy_trend, channel_velocity_trend, channel_avg_confidence_30d,
      channel_videos_30d, channel_unique_tickers_30d,
      ticker_bullish_ratio_30d, ticker_mention_velocity_7d, ticker_weighted_confidence_30d,
      ticker_hit_rate_30d, ticker_unique_channels_30d,
      mention_confidence, mention_sentiment,
      channel_ticker_hit_rate_7d, channel_ticker_hit_rate_30d,
      channel_ticker_hit_rate_90d, channel_ticker_hit_rate_180d, channel_ticker_count,
      day_of_week, is_monday, is_friday, day_of_month, is_month_end, is_month_start,
      spy_return_7d, spy_realized_vol_20d,
      channel_is_new, ticker_is_new, channel_sample_size,
      features_built_at
    ) VALUES (
      @mentionId, @ticker, @channelId, @mentionDate,
      @hit7d, @hit30d, @hit90d, @hit180d,
      @channelAccuracy7d, @channelAccuracy30d, @channelAccuracy90d,
      @channelAccuracyTrend, @channelVelocityTrend, @channelAvgConfidence30d,
      @channelVideos30d, @channelUniqueTickers30d,
      @tickerBullishRatio30d, @tickerMentionVelocity7d, @tickerWeightedConfidence30d,
      @tickerHitRate30d, @tickerUniqueChannels30d,
      @mentionConfidence, @mentionSentiment,
      @channelTickerHitRate7d, @channelTickerHitRate30d,
      @channelTickerHitRate90d, @channelTickerHitRate180d, @channelTickerCount,
      @dayOfWeek, @isMonday, @isFriday, @dayOfMonth, @isMonthEnd, @isMonthStart,
      @spyReturn7d, @spyRealizedVol20d,
      @channelIsNew, @tickerIsNew, @channelSampleSize,
      @featuresBuiltAt
    )
    ON CONFLICT(mention_id) DO UPDATE SET
      hit_7d = excluded.hit_7d,
      hit_30d = excluded.hit_30d,
      hit_90d = excluded.hit_90d,
      hit_180d = excluded.hit_180d,
      channel_accuracy_7d = excluded.channel_accuracy_7d,
      channel_accuracy_30d = excluded.channel_accuracy_30d,
      channel_accuracy_90d = excluded.channel_accuracy_90d,
      channel_accuracy_trend = excluded.channel_accuracy_trend,
      channel_velocity_trend = excluded.channel_velocity_trend,
      channel_avg_confidence_30d = excluded.channel_avg_confidence_30d,
      channel_videos_30d = excluded.channel_videos_30d,
      channel_unique_tickers_30d = excluded.channel_unique_tickers_30d,
      ticker_bullish_ratio_30d = excluded.ticker_bullish_ratio_30d,
      ticker_mention_velocity_7d = excluded.ticker_mention_velocity_7d,
      ticker_weighted_confidence_30d = excluded.ticker_weighted_confidence_30d,
      ticker_hit_rate_30d = excluded.ticker_hit_rate_30d,
      ticker_unique_channels_30d = excluded.ticker_unique_channels_30d,
      channel_ticker_hit_rate_7d = excluded.channel_ticker_hit_rate_7d,
      channel_ticker_hit_rate_30d = excluded.channel_ticker_hit_rate_30d,
      channel_ticker_hit_rate_90d = excluded.channel_ticker_hit_rate_90d,
      channel_ticker_hit_rate_180d = excluded.channel_ticker_hit_rate_180d,
      channel_ticker_count = excluded.channel_ticker_count,
      spy_return_7d = excluded.spy_return_7d,
      spy_realized_vol_20d = excluded.spy_realized_vol_20d,
      channel_is_new = excluded.channel_is_new,
      ticker_is_new = excluded.ticker_is_new,
      channel_sample_size = excluded.channel_sample_size,
      features_built_at = excluded.features_built_at
  `).run({
    mentionId: features.mentionId,
    ticker: features.ticker,
    channelId: features.channelId,
    mentionDate: features.mentionDate,
    hit7d: features.hit7d,
    hit30d: features.hit30d,
    hit90d: features.hit90d,
    hit180d: features.hit180d,
    channelAccuracy7d: features.channelAccuracy7d,
    channelAccuracy30d: features.channelAccuracy30d,
    channelAccuracy90d: features.channelAccuracy90d,
    channelAccuracyTrend: features.channelAccuracyTrend,
    channelVelocityTrend: features.channelVelocityTrend,
    channelAvgConfidence30d: features.channelAvgConfidence30d,
    channelVideos30d: features.channelVideos30d,
    channelUniqueTickers30d: features.channelUniqueTickers30d,
    tickerBullishRatio30d: features.tickerBullishRatio30d,
    tickerMentionVelocity7d: features.tickerMentionVelocity7d,
    tickerWeightedConfidence30d: features.tickerWeightedConfidence30d,
    tickerHitRate30d: features.tickerHitRate30d,
    tickerUniqueChannels30d: features.tickerUniqueChannels30d,
    mentionConfidence: features.mentionConfidence,
    mentionSentiment: features.mentionSentiment,
    channelTickerHitRate7d: features.channelTickerHitRate7d,
    channelTickerHitRate30d: features.channelTickerHitRate30d,
    channelTickerHitRate90d: features.channelTickerHitRate90d,
    channelTickerHitRate180d: features.channelTickerHitRate180d,
    channelTickerCount: features.channelTickerCount,
    dayOfWeek: features.dayOfWeek,
    isMonday: features.isMonday ? 1 : 0,
    isFriday: features.isFriday ? 1 : 0,
    dayOfMonth: features.dayOfMonth,
    isMonthEnd: features.isMonthEnd ? 1 : 0,
    isMonthStart: features.isMonthStart ? 1 : 0,
    spyReturn7d: features.spyReturn7d,
    spyRealizedVol20d: features.spyRealizedVol20d,
    channelIsNew: features.channelIsNew ? 1 : 0,
    tickerIsNew: features.tickerIsNew ? 1 : 0,
    channelSampleSize: features.channelSampleSize,
    featuresBuiltAt: features.featuresBuiltAt,
  });
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "savePredictionFeatures"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.8): add savePredictionFeatures with upsert"
```

---

### Task 15: Add getMentionsForFeatureBuild query

**Files:**
- Modify: `src/activities/features.ts`
- Test: `src/__tests__/activities/features.test.ts`

**Step 1: Write the failing test**

Add to `src/__tests__/activities/features.test.ts`:

```typescript
import { getMentionsForFeatureBuild } from '../../activities/features.js';

describe('getMentionsForFeatureBuild', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = initDatabase(':memory:');
    db.prepare(`INSERT INTO channels (id, name, added_at) VALUES (?, ?, datetime('now'))`).run('ch1', 'Test');
    db.prepare(`INSERT INTO videos (id, channel_id, title, published_at) VALUES (?, ?, ?, ?)`).run('v1', 'ch1', 'Test', '2024-06-15');
  });

  afterEach(() => {
    db.close();
  });

  it('should return mention IDs that need features built', async () => {
    // Insert mentions
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(2, 'v1', 'NVDA', 'bearish', 0.7, '2024-06-15');

    const mentionIds = await getMentionsForFeatureBuild();

    expect(mentionIds).toContain(1);
    expect(mentionIds).toContain(2);
  });

  it('should include mentions that already have features (for rebuild)', async () => {
    db.prepare(`INSERT INTO mentions (id, video_id, ticker, sentiment, confidence, extracted_at, mention_date) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)`).run(1, 'v1', 'AAPL', 'bullish', 0.8, '2024-06-15');

    // Insert existing features
    db.prepare(`
      INSERT INTO prediction_features (mention_id, ticker, channel_id, mention_date, mention_confidence, mention_sentiment, features_built_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(1, 'AAPL', 'ch1', '2024-06-15', 0.8, 'bullish');

    const mentionIds = await getMentionsForFeatureBuild();

    // Should still include it for rebuild
    expect(mentionIds).toContain(1);
  });

  it('should return empty array when no mentions exist', async () => {
    const mentionIds = await getMentionsForFeatureBuild();
    expect(mentionIds).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMentionsForFeatureBuild"`
Expected: FAIL - function not exported

**Step 3: Write minimal implementation**

Add to `src/activities/features.ts`:

```typescript
/**
 * Get all mention IDs that should have features built.
 * Returns all mentions (for full rebuild approach).
 */
export async function getMentionsForFeatureBuild(): Promise<number[]> {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT id FROM mentions
    WHERE mention_date IS NOT NULL
    ORDER BY mention_date DESC
  `).all() as Array<{ id: number }>;

  return rows.map(r => r.id);
}
```

**Step 4: Run test to verify it passes**

Run: `npm test -- src/__tests__/activities/features.test.ts -t "getMentionsForFeatureBuild"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/features.ts src/__tests__/activities/features.test.ts
git commit -m "feat(e5.8): add getMentionsForFeatureBuild query"
```

---

*Continued in Part 4...*
