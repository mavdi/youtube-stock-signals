# Epic 8: Backfill System

## Overview

Orchestration layer for historical data ingestion, coordinating video backfill, price backfill, and validation. Uses Temporal workflows for reliability, checkpointing, and resume capability.

## E8.1: Backfill Scope

**What needs backfilling:**
1. **Videos** - Historical videos from channels (yt-dlp)
2. **Transcripts** - For those videos
3. **Extractions** - LLM extraction from transcripts
4. **Prices** - OHLCV for tickers mentioned + SPY baseline
5. **Validation** - Outcome calculation for mature windows

**Processing Order:** Oldest-first, so validation windows mature properly.

---

## E8.2: Backfill Orchestration

### Central Flow
```
backfillChannelWorkflow(channelId, options)
├── 1. Fetch video list (yt-dlp, respecting depth)
├── 2. For each video (oldest first):
│   ├── Fetch transcript
│   ├── Extract mentions (LLM)
│   └── Queue price backfill for new tickers
├── 3. Trigger price backfill for all tickers found
├── 4. Validate mature mentions (outcome windows passed)
└── 5. Update channel stats
```

### Options Interface
```typescript
interface BackfillOptions {
  maxAgeDays: number;       // how far back (default: 365)
  skipExisting: boolean;    // skip already processed videos
  validateOnly: boolean;    // skip ingestion, just validate
}
```

---

## E8.3: Depth Control

### Time-Based Only
No video count limits - process all videos within time window for consistent coverage.

```typescript
const BACKFILL_DEFAULTS = {
  maxAgeDays: 365,
  batchSize: 10,            // videos per batch before checkpoint
  delayBetweenVideos: 2000  // rate limiting (ms)
}
```

### Per-Channel Override
```json
// channels.json
{
  "channelId": "UC...",
  "name": "Example Channel",
  "backfill": {
    "maxAgeDays": 730,      // 2 years for high-value channel
    "priority": "high"
  }
}
```

### Processing Order
1. Fetch all videos within time window
2. Sort oldest-first (validation windows mature properly)
3. Process in batches with checkpoints
4. Resume from last checkpoint on failure

---

## E8.4: Price Backfill Coordination

### Problem
Can't validate mentions until prices exist for that date range.

### Flow
```
Video processed (mentions extracted)
    ↓
Collect unique tickers from mentions
    ↓
For each ticker:
    - Check: do we have prices for mention_date to mention_date + 180d?
    - If not: queue price backfill for missing range
    ↓
Price backfill completes
    ↓
Trigger validation for mentions now ready
```

### Price Backfill Job
```typescript
interface PriceBackfillJob {
  ticker: string;
  startDate: string;    // earliest mention date
  endDate: string;      // latest mention date + 180d
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
}
```

### Price Range Calculation
```typescript
function getPriceBackfillRange(mentions: Mention[]): { start: string, end: string } {
  const dates = mentions.map(m => new Date(m.mentionDate));
  const earliest = min(dates);
  const latest = max(dates);

  return {
    start: earliest,
    end: addDays(latest, 180)  // cover longest outcome window
  };
}
```

---

## E8.5: Backfill Monitoring & Resume

### Backfill Jobs Table
```sql
CREATE TABLE backfill_jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,           -- 'channel' | 'price' | 'validation'
  target_id TEXT NOT NULL,      -- channelId or ticker
  status TEXT NOT NULL,         -- 'pending' | 'running' | 'completed' | 'failed' | 'paused'
  progress_current INTEGER,     -- videos/days processed
  progress_total INTEGER,       -- total to process
  last_checkpoint TEXT,         -- last processed videoId/date (for resume)
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
```

### Resume Capability
- On failure: status = 'failed', last_checkpoint saved
- Resume: pick up from last_checkpoint, skip already processed
- Pause/resume support for long-running backfills

### Monitoring Queries
```sql
-- Active backfills
SELECT * FROM backfill_jobs WHERE status = 'running';

-- Failed jobs needing attention
SELECT * FROM backfill_jobs WHERE status = 'failed';

-- Progress summary
SELECT type, status, COUNT(*) FROM backfill_jobs GROUP BY type, status;

-- Channel backfill progress
SELECT
  target_id,
  progress_current || '/' || progress_total as progress,
  status
FROM backfill_jobs
WHERE type = 'channel';
```

---

## E8.6: Temporal Workflows

### 1. backfillChannelWorkflow
```typescript
async function backfillChannelWorkflow(
  channelId: string,
  options: BackfillOptions
): Promise<BackfillResult> {
  // Create/update job record
  const jobId = await createBackfillJob('channel', channelId);

  // Fetch video list within time window
  const videos = await fetchChannelVideos(channelId, options.maxAgeDays);
  await updateJobProgress(jobId, 0, videos.length);

  // Sort oldest first
  videos.sort((a, b) => a.publishedAt - b.publishedAt);

  const tickersFound = new Set<string>();

  // Process in batches
  for (let i = 0; i < videos.length; i += options.batchSize) {
    const batch = videos.slice(i, i + options.batchSize);

    for (const video of batch) {
      if (options.skipExisting && await videoExists(video.id)) {
        continue;
      }

      // Child workflow for isolation
      const mentions = await executeChild(processVideoWorkflow, { video });
      mentions.forEach(m => tickersFound.add(m.ticker));
    }

    // Checkpoint after each batch
    await updateJobCheckpoint(jobId, batch[batch.length - 1].id);
    await updateJobProgress(jobId, i + batch.length, videos.length);
  }

  return { jobId, videosProcessed: videos.length, tickersFound: [...tickersFound] };
}
```

### 2. backfillPricesWorkflow
```typescript
async function backfillPricesWorkflow(
  ticker: string,
  startDate: string,
  endDate: string
): Promise<void> {
  const jobId = await createBackfillJob('price', ticker);

  // Check existing price coverage
  const missing = await findMissingPriceDates(ticker, startDate, endDate);

  if (missing.length === 0) {
    await completeJob(jobId);
    return;
  }

  // Fetch from Tiingo in chunks (API limits)
  for (const range of chunkDateRanges(missing, 365)) {
    const prices = await fetchTiingoPrices(ticker, range.start, range.end);
    await storePrices(ticker, prices);
    await updateJobCheckpoint(jobId, range.end);
  }

  await completeJob(jobId);
}
```

### 3. backfillValidationWorkflow
```typescript
async function backfillValidationWorkflow(
  scope: { channelId?: string } | 'all'
): Promise<ValidationResult> {
  const jobId = await createBackfillJob('validation', scope.channelId || 'all');

  // Find mentions ready for validation:
  // - Outcome window has passed (mention_date + window_days < today)
  // - Prices available for the range
  // - Not yet validated
  const mentions = await findValidatableMentions(scope);

  await updateJobProgress(jobId, 0, mentions.length);

  for (let i = 0; i < mentions.length; i++) {
    const mention = mentions[i];
    await validateMention(mention);
    await updateJobProgress(jobId, i + 1, mentions.length);
  }

  // Refresh aggregations
  await refreshChannelStats();
  await refreshTickerStats();

  await completeJob(jobId);

  return { validated: mentions.length };
}
```

### 4. fullBackfillWorkflow (Orchestrator)

**CRITICAL CHANGE:** Process chronologically with daily snapshots to prevent look-ahead bias.

The original approach (extract all → price all → validate all → rebuild aggregations) creates aggregation snapshots retroactively with knowledge of all future outcomes. This causes look-ahead bias in features.

**New approach:** Process date-by-date across all channels, building aggregations incrementally.

```typescript
async function fullBackfillWorkflow(
  channelIds: string[],
  options: BackfillOptions
): Promise<void> {
  // Calculate date range to process
  const endDate = getTodayDate();
  const startDate = subtractDays(endDate, options.maxAgeDays);
  const allDates = getDateRange(startDate, endDate);

  console.log(`Processing ${allDates.length} days from ${startDate} to ${endDate}`);

  // Collect all tickers as we find them
  const allTickers = new Set<string>(['SPY', 'QQQ']);  // Baseline tickers

  for (const date of allDates) {
    if (isWeekend(date)) continue;

    console.log(`Processing ${date}...`);

    // Phase 1a: Extract videos published on this date (all channels)
    for (const channelId of channelIds) {
      const videos = await getVideosPublishedOnDate(channelId, date);

      for (const video of videos) {
        if (options.skipExisting && await videoExists(video.id)) continue;

        const mentions = await executeChild(processVideoWorkflow, { video });
        mentions.forEach(m => allTickers.add(m.ticker));
      }
    }

    // Phase 1b: Backfill prices for tickers mentioned today
    // Need prices from today through today + 180 days for validation
    const tickersFromToday = await getTickersMentionedOnDate(date);
    for (const ticker of tickersFromToday) {
      await executeChild(backfillPricesWorkflow, {
        ticker,
        startDate: date,
        endDate: addDays(date, 180)
      });
    }

    // Phase 1c: Validate any mentions that are now mature
    // A mention from (date - windowDays) is mature today
    await validateMatureMentionsAsOf(date);

    // Phase 1d: BUILD AGGREGATION SNAPSHOT FOR TODAY
    // CRITICAL: This snapshot only uses outcomes that were mature by this date
    // This prevents look-ahead bias when features are looked up later
    await buildAggregationSnapshot(date);

    // Checkpoint progress
    await updateBackfillProgress(date);
  }

  // Phase 2: Build features for all mentions now that aggregations exist
  console.log("Building prediction features...");
  await executeChild(buildAllPredictionFeaturesWorkflow);

  console.log("Backfill complete!");
}

async function buildAggregationSnapshot(date: string): Promise<void> {
  // Channel features for this date
  const channels = await getAllChannels();
  for (const channel of channels) {
    // Uses time-aware queries from E4 that filter by outcome maturity
    const features = await calculateChannelFeatures(channel.id, date);
    await saveChannelFeatures(features);
  }

  // Ticker aggregations for this date
  const tickers = await getActiveTickers(date);
  for (const ticker of tickers) {
    const agg = await calculateTickerAggregation(ticker, date);
    await saveTickerAggregation(agg);
  }
}

async function validateMatureMentionsAsOf(date: string): Promise<void> {
  // Find mentions whose windows have matured by this date
  // For 30d window: mention_date + 30 <= date
  const matureMentions = await db.all(`
    SELECT DISTINCT m.id
    FROM mentions m
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE o.id IS NULL
      AND date(m.mention_date, '+30 days') <= ?
  `, [date]);

  for (const mention of matureMentions) {
    await validateMention(mention.id);
  }
}
```

### Why Incremental (Not Batch)?

| Approach | Aggregation Snapshots | Look-Ahead Bias |
|----------|----------------------|-----------------|
| Batch (original) | Built retroactively with all data | ✗ Snapshots use future outcomes |
| Incremental (new) | Built daily with data available at that time | ✓ Time-consistent |

**Trade-off:** Incremental is O(days × channels) vs O(channels + days). Slower but correct.

---

## E8.7: CLI / Triggers

### Manual Triggers
```bash
# Backfill single channel
npm run backfill:channel -- --channelId=UC... --maxAgeDays=365

# Backfill all configured channels
npm run backfill:all -- --maxAgeDays=365

# Backfill prices only (for existing mentions)
npm run backfill:prices

# Run validation only (skip ingestion)
npm run backfill:validate

# Resume failed job
npm run backfill:resume -- --jobId=abc123
```

### Dashboard Integration
- View backfill job status
- Progress bars for running jobs
- Retry failed jobs
- Pause/resume controls

---

## Implementation Notes

### Incremental vs Batch Backfill

**CRITICAL:** The backfill must process chronologically to prevent look-ahead bias.

| Component | Batch Approach (wrong) | Incremental Approach (correct) |
|-----------|------------------------|-------------------------------|
| Video extraction | All channels, all videos | All channels, one date at a time |
| Price backfill | All tickers, full range | Per-ticker as discovered |
| Validation | All mature mentions at end | Per-date as windows mature |
| Aggregation snapshots | Rebuild retroactively | Build incrementally per date |

The incremental approach ensures that aggregation snapshots for June 15 only use outcomes that were known on June 15 - not outcomes that matured later.

### Concurrency Limits
- Daily processing: sequential (to maintain chronological order)
- Channel video extraction within a day: max 3 concurrent (rate limiting)
- Price fetches within a day: max 5 concurrent (Tiingo API limits)
- Video processing: sequential within channel (transcript/LLM)

### Error Handling
- Retry transient failures (network, API limits)
- Checkpoint after each date (allows resume from any point)
- Failed jobs retain last processed date for resume
- Alert on repeated failures (same video/ticker)

### Idempotency
- Check video exists before processing
- Check price exists before fetching
- Check outcome exists before validating
- Check aggregation snapshot exists before building
- Safe to re-run from any date

### Validation Separation
**IMPORTANT:** Validation happens as part of daily processing, but only for mature windows.

When processing date D:
1. Extract videos published on D
2. Validate mentions from D-30, D-90, D-180 (mature windows)
3. Build aggregation snapshot for D using only mature outcomes

This ensures features for a mention on date D are calculated using data that existed on D-1.

---

## E8.8: Health Check & Monitoring

### healthCheck Function

```typescript
interface HealthStatus {
  status: 'healthy' | 'warning' | 'critical';
  checks: HealthCheck[];
  timestamp: string;
}

interface HealthCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
  value?: number;
  threshold?: number;
}

async function healthCheck(): Promise<HealthStatus> {
  const checks: HealthCheck[] = [];

  // 1. Backfill job health
  const failedJobs = await query(`
    SELECT COUNT(*) as count FROM backfill_jobs
    WHERE status = 'failed' AND created_at > datetime('now', '-24 hours')
  `);
  checks.push({
    name: 'failed_backfill_jobs_24h',
    status: failedJobs.count > 5 ? 'fail' : failedJobs.count > 0 ? 'warn' : 'pass',
    message: `${failedJobs.count} failed backfill jobs in last 24h`,
    value: failedJobs.count,
    threshold: 5
  });

  // 2. Stale data detection
  const latestVideo = await query(`
    SELECT MAX(published_at) as latest FROM videos
  `);
  const hoursSinceLastVideo = (Date.now() - new Date(latestVideo.latest).getTime()) / (1000 * 60 * 60);
  checks.push({
    name: 'latest_video_age',
    status: hoursSinceLastVideo > 48 ? 'fail' : hoursSinceLastVideo > 24 ? 'warn' : 'pass',
    message: `Last video processed ${hoursSinceLastVideo.toFixed(1)} hours ago`,
    value: hoursSinceLastVideo,
    threshold: 24
  });

  // 3. Price data freshness
  const latestPrice = await query(`
    SELECT MAX(date) as latest FROM prices WHERE ticker = 'SPY'
  `);
  const daysSinceLastPrice = (Date.now() - new Date(latestPrice.latest).getTime()) / (1000 * 60 * 60 * 24);
  checks.push({
    name: 'spy_price_freshness',
    status: daysSinceLastPrice > 3 ? 'fail' : daysSinceLastPrice > 1 ? 'warn' : 'pass',
    message: `SPY prices last updated ${daysSinceLastPrice.toFixed(1)} days ago`,
    value: daysSinceLastPrice,
    threshold: 1
  });

  // 4. Pending validations
  const pendingValidations = await query(`
    SELECT COUNT(*) as count FROM mentions m
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE o.id IS NULL
    AND m.mention_date < date('now', '-35 days')
  `);
  checks.push({
    name: 'pending_validations',
    status: pendingValidations.count > 100 ? 'fail' : pendingValidations.count > 20 ? 'warn' : 'pass',
    message: `${pendingValidations.count} mentions awaiting validation (>35d old)`,
    value: pendingValidations.count,
    threshold: 100
  });

  // 5. Extraction error rate
  const recentExtractions = await query(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as errors
    FROM videos
    WHERE created_at > datetime('now', '-24 hours')
  `);
  const errorRate = recentExtractions.total > 0
    ? recentExtractions.errors / recentExtractions.total
    : 0;
  checks.push({
    name: 'extraction_error_rate_24h',
    status: errorRate > 0.2 ? 'fail' : errorRate > 0.05 ? 'warn' : 'pass',
    message: `${(errorRate * 100).toFixed(1)}% extraction error rate (${recentExtractions.errors}/${recentExtractions.total})`,
    value: errorRate,
    threshold: 0.05
  });

  // Determine overall status
  const hasFailure = checks.some(c => c.status === 'fail');
  const hasWarning = checks.some(c => c.status === 'warn');

  return {
    status: hasFailure ? 'critical' : hasWarning ? 'warning' : 'healthy',
    checks,
    timestamp: new Date().toISOString()
  };
}
```

### Health Check Integration

```typescript
// Run on schedule (every 15 minutes)
async function scheduledHealthCheck(): Promise<void> {
  const health = await healthCheck();

  // Log status
  console.log(`Health: ${health.status}`);
  for (const check of health.checks) {
    if (check.status !== 'pass') {
      console.log(`  [${check.status.toUpperCase()}] ${check.name}: ${check.message}`);
    }
  }

  // Store for dashboard
  await storeHealthSnapshot(health);

  // Alert on critical (integrate with external alerting)
  if (health.status === 'critical') {
    // Option: webhook, email, Slack, etc.
    await sendHealthAlert(health);
  }
}
```

### Dashboard Health Display
- Traffic light indicator (green/yellow/red)
- List of warning/failed checks
- Historical health timeline
- One-click re-run for failed jobs

---

## E8.9: Test Suite

### Backfill Chronological Order Tests

```typescript
// tests/unit/backfill/chronological-order.test.ts

describe('Backfill Chronological Processing', () => {
  describe('date ordering', () => {
    it('should process dates in ascending order', async () => {
      const processedDates: string[] = [];

      // Mock buildAggregationSnapshot to capture order
      const mockBuildSnapshot = jest.fn((date: string) => {
        processedDates.push(date);
      });

      await fullBackfillWorkflow(['channel-1'], {
        maxAgeDays: 30,
        buildAggregationSnapshot: mockBuildSnapshot
      });

      // Verify chronological order
      for (let i = 1; i < processedDates.length; i++) {
        expect(new Date(processedDates[i])).toBeGreaterThan(
          new Date(processedDates[i - 1])
        );
      }
    });

    it('should skip weekends', async () => {
      const processedDates: string[] = [];

      const mockBuildSnapshot = jest.fn((date: string) => {
        processedDates.push(date);
      });

      await fullBackfillWorkflow(['channel-1'], {
        maxAgeDays: 14,
        buildAggregationSnapshot: mockBuildSnapshot
      });

      // No Saturday (6) or Sunday (0) in processed dates
      for (const date of processedDates) {
        const day = new Date(date).getDay();
        expect(day).not.toBe(0);  // Sunday
        expect(day).not.toBe(6);  // Saturday
      }
    });
  });

  describe('daily snapshot isolation', () => {
    it('should build snapshot using only data available on that date', async () => {
      const db = await createTestDatabase();
      const snapshotDate = '2024-06-15';

      // Insert mention with outcome that matures AFTER snapshot date
      await insertMentionWithOutcome(db, {
        channelId: 'channel-1',
        mentionDate: '2024-06-01',
        windowDays: 30,  // Matures July 1
        hit: true
      });

      // Build snapshot for June 15
      await buildAggregationSnapshot(snapshotDate);

      const snapshot = await getChannelSnapshot(db, 'channel-1', snapshotDate);

      // Should NOT include the June 1 outcome (not mature until July 1)
      expect(snapshot.predictions_30d).toBe(0);
    });
  });
});
```

### Backfill vs Forward Consistency Tests

```typescript
// tests/integration/backfill-consistency.test.ts

describe('Backfill Consistency', () => {
  it('should produce identical results to forward simulation', async () => {
    const db = await createTestDatabase();
    const channelIds = ['channel-1', 'channel-2'];
    const startDate = '2024-01-01';
    const endDate = '2024-06-30';

    // Seed historical data
    await seedHistoricalMentions(db, {
      channelIds,
      startDate,
      endDate,
      mentionsPerDay: 3
    });

    // Approach 1: Simulate forward in time
    const forwardSnapshots: Map<string, ChannelStats[]> = new Map();
    for (const date of dateRange(startDate, endDate)) {
      await simulateDay(db, date);

      // Capture snapshots at checkpoints
      if (date.endsWith('-15') || date.endsWith('-30') || date.endsWith('-31')) {
        const stats = await getChannelStats(db);
        forwardSnapshots.set(date, stats);
      }
    }

    // Reset database
    await resetAggregations(db);

    // Approach 2: Run incremental backfill
    await fullBackfillWorkflow(channelIds, {
      maxAgeDays: 180,
      startDate,
      endDate
    });

    // Compare snapshots at each checkpoint
    for (const [date, forwardStats] of forwardSnapshots) {
      const backfillStats = await getChannelStatsSnapshot(db, date);

      expect(backfillStats).toMatchObject(
        expect.arrayContaining(
          forwardStats.map(s => expect.objectContaining({
            channelId: s.channelId,
            accuracy30d: expect.closeTo(s.accuracy30d, 4),
            totalPredictions30d: s.totalPredictions30d
          }))
        )
      );
    }
  });

  it('should handle incremental backfill after initial run', async () => {
    const db = await createTestDatabase();

    // Initial backfill to March
    await seedHistoricalMentions(db, {
      startDate: '2024-01-01',
      endDate: '2024-03-31'
    });
    await fullBackfillWorkflow(['channel-1'], {
      startDate: '2024-01-01',
      endDate: '2024-03-31'
    });

    const marchStats = await getChannelStatsSnapshot(db, '2024-03-31');

    // Add more data and run incremental
    await seedHistoricalMentions(db, {
      startDate: '2024-04-01',
      endDate: '2024-06-30'
    });
    await runIncrementalBackfill(['channel-1'], {
      startDate: '2024-04-01',
      endDate: '2024-06-30'
    });

    // March snapshot should be unchanged
    const marchStatsAfter = await getChannelStatsSnapshot(db, '2024-03-31');
    expect(marchStatsAfter).toEqual(marchStats);

    // June snapshot should exist with more data
    const juneStats = await getChannelStatsSnapshot(db, '2024-06-30');
    expect(juneStats.totalPredictions30d).toBeGreaterThan(
      marchStats.totalPredictions30d
    );
  });
});
```

### Backfill Resume Tests

```typescript
// tests/unit/backfill/resume.test.ts

describe('Backfill Resume Capability', () => {
  it('should resume from last checkpoint on failure', async () => {
    const db = await createTestDatabase();
    let callCount = 0;

    // Mock that fails on 5th date
    const mockProcessDate = jest.fn(async (date: string) => {
      callCount++;
      if (callCount === 5) {
        throw new Error('Simulated failure');
      }
      await processDate(db, date);
    });

    // First run - fails
    await expect(
      fullBackfillWorkflow(['channel-1'], {
        maxAgeDays: 30,
        processDate: mockProcessDate
      })
    ).rejects.toThrow('Simulated failure');

    // Check checkpoint was saved
    const job = await getBackfillJob(db, 'channel-1');
    expect(job.status).toBe('failed');
    expect(job.lastCheckpoint).not.toBeNull();

    // Resume from checkpoint
    callCount = 0;  // Reset counter
    await resumeBackfillJob(job.id);

    // Should only process remaining dates
    const totalDates = getBusinessDays(30);
    expect(callCount).toBeLessThan(totalDates);
  });

  it('should save checkpoint after each date', async () => {
    const db = await createTestDatabase();
    const checkpoints: string[] = [];

    const mockUpdateCheckpoint = jest.fn((date: string) => {
      checkpoints.push(date);
    });

    await fullBackfillWorkflow(['channel-1'], {
      maxAgeDays: 10,
      updateCheckpoint: mockUpdateCheckpoint
    });

    // Should have checkpoint for each business day
    const businessDays = getBusinessDays(10);
    expect(checkpoints.length).toBe(businessDays);
  });

  it('should be idempotent when re-run', async () => {
    const db = await createTestDatabase();

    // Run twice
    await fullBackfillWorkflow(['channel-1'], { maxAgeDays: 30 });
    const firstRunStats = await getChannelStats(db);

    await fullBackfillWorkflow(['channel-1'], { maxAgeDays: 30 });
    const secondRunStats = await getChannelStats(db);

    // Results should be identical
    expect(secondRunStats).toEqual(firstRunStats);
  });
});
```

### Price Backfill Coordination Tests

```typescript
// tests/unit/backfill/price-coordination.test.ts

describe('Price Backfill Coordination', () => {
  it('should fetch prices for mentioned tickers', async () => {
    const db = await createTestDatabase();
    const fetchedTickers: string[] = [];

    const mockFetchPrices = jest.fn(async (ticker: string) => {
      fetchedTickers.push(ticker);
    });

    // Insert mentions with various tickers
    await insertMention(db, { ticker: 'AAPL', date: '2024-06-01' });
    await insertMention(db, { ticker: 'MSFT', date: '2024-06-01' });
    await insertMention(db, { ticker: 'AAPL', date: '2024-06-02' });  // Duplicate

    await fullBackfillWorkflow(['channel-1'], {
      fetchPrices: mockFetchPrices
    });

    // Should fetch each unique ticker once
    expect(new Set(fetchedTickers)).toEqual(new Set(['AAPL', 'MSFT', 'SPY', 'QQQ']));
  });

  it('should calculate correct price range for ticker', async () => {
    const ticker = 'AAPL';
    const mentions = [
      { date: '2024-03-01' },
      { date: '2024-04-15' },
      { date: '2024-05-30' }
    ];

    const range = getPriceBackfillRange(mentions);

    // Should start at earliest mention
    expect(range.start).toBe('2024-03-01');
    // Should end 180 days after latest mention
    expect(range.end).toBe('2024-11-26');  // May 30 + 180 days
  });

  it('should not fetch prices that already exist', async () => {
    const db = await createTestDatabase();
    let fetchCount = 0;

    // Pre-populate prices for AAPL
    await seedPrices(db, 'AAPL', '2024-01-01', '2024-12-31');

    const mockFetchPrices = jest.fn(async () => {
      fetchCount++;
    });

    await insertMention(db, { ticker: 'AAPL', date: '2024-06-01' });

    await fullBackfillWorkflow(['channel-1'], {
      fetchPrices: mockFetchPrices
    });

    // Should not fetch AAPL (already have prices)
    expect(fetchCount).toBe(0);
  });
});
```

### Health Check Tests

```typescript
// tests/unit/backfill/health-check.test.ts

describe('Backfill Health Check', () => {
  it('should detect failed jobs', async () => {
    const db = await createTestDatabase();

    // Insert failed job
    await insertBackfillJob(db, {
      type: 'channel',
      targetId: 'channel-1',
      status: 'failed',
      createdAt: new Date().toISOString()
    });

    const health = await healthCheck();

    expect(health.status).not.toBe('healthy');
    const failedCheck = health.checks.find(c => c.name === 'failed_backfill_jobs_24h');
    expect(failedCheck?.status).not.toBe('pass');
  });

  it('should detect stale video data', async () => {
    const db = await createTestDatabase();

    // Insert old video (3 days ago)
    await insertVideo(db, {
      publishedAt: subtractDays(new Date(), 3).toISOString()
    });

    const health = await healthCheck();

    const staleCheck = health.checks.find(c => c.name === 'latest_video_age');
    expect(staleCheck?.status).toBe('warn');
  });

  it('should detect pending validations', async () => {
    const db = await createTestDatabase();

    // Insert old mention without outcome
    for (let i = 0; i < 50; i++) {
      await insertMention(db, {
        date: subtractDays(new Date(), 40).toISOString().split('T')[0],
        ticker: 'AAPL'
      });
    }

    const health = await healthCheck();

    const pendingCheck = health.checks.find(c => c.name === 'pending_validations');
    expect(pendingCheck?.status).toBe('warn');
  });

  it('should return healthy when all checks pass', async () => {
    const db = await createTestDatabase();

    // Insert recent, healthy data
    await insertVideo(db, { publishedAt: new Date().toISOString() });
    await insertPrice(db, { ticker: 'SPY', date: new Date().toISOString().split('T')[0] });

    const health = await healthCheck();

    expect(health.status).toBe('healthy');
    expect(health.checks.every(c => c.status === 'pass')).toBe(true);
  });
});
```

### Integration Tests

```typescript
// tests/integration/backfill-pipeline.test.ts

describe('Backfill Pipeline Integration', () => {
  it('should complete full backfill with all phases', async () => {
    const db = await createTestDatabase();
    const channelIds = ['channel-1'];

    // Seed test data
    await seedChannel(db, channelIds[0]);
    await mockYouTubeVideos(channelIds[0], 10);

    // Run full backfill
    const result = await fullBackfillWorkflow(channelIds, {
      maxAgeDays: 60
    });

    // Verify all phases completed
    expect(result.videosProcessed).toBe(10);
    expect(result.tickersFound.length).toBeGreaterThan(0);

    // Verify data integrity
    const mentions = await getAllMentions(db);
    expect(mentions.length).toBeGreaterThan(0);

    // Verify aggregation snapshots exist
    const snapshots = await db.all(`
      SELECT DISTINCT date FROM channel_features
      WHERE channel_id = ?
    `, [channelIds[0]]);
    expect(snapshots.length).toBeGreaterThan(30);  // ~60 days minus weekends

    // Verify features built
    const features = await db.all(`SELECT * FROM prediction_features`);
    expect(features.length).toBeGreaterThan(0);
  });

  it('should maintain temporal consistency throughout pipeline', async () => {
    const db = await createTestDatabase();

    await fullBackfillWorkflow(['channel-1'], { maxAgeDays: 90 });

    // For each prediction_features row:
    // - channel features should be from day before mention
    // - outcomes should only include mature windows
    const features = await db.all(`
      SELECT
        pf.mention_id,
        pf.mention_date,
        cf.date as channel_feature_date
      FROM prediction_features pf
      LEFT JOIN channel_features cf
        ON pf.channel_id = cf.channel_id
        AND cf.date = date(pf.mention_date, '-1 day')
    `);

    for (const row of features) {
      // Channel features should be from day before
      expect(new Date(row.channel_feature_date)).toBeLessThan(
        new Date(row.mention_date)
      );
    }
  });
});
```

### Golden Dataset Tests

```typescript
// tests/golden/backfill-golden.test.ts

describe('Backfill Golden Dataset', () => {
  const goldenDir = join(__dirname, 'fixtures');

  interface GoldenCase {
    input: {
      channels: Channel[];
      videos: Video[];
      prices: PriceRecord[];
    };
    expected: {
      mentions: Mention[];
      outcomes: Outcome[];
      channelStats: ChannelStats[];
      predictionFeatures: FeatureRow[];
    };
  }

  const loadGoldenCase = (name: string): GoldenCase => {
    return JSON.parse(readFileSync(join(goldenDir, `${name}.json`), 'utf-8'));
  };

  it('should match golden output for standard backfill', async () => {
    const golden = loadGoldenCase('standard-backfill');
    const db = await createTestDatabase();

    // Seed input data
    for (const channel of golden.input.channels) {
      await insertChannel(db, channel);
    }
    for (const video of golden.input.videos) {
      await insertVideo(db, video);
    }
    for (const price of golden.input.prices) {
      await insertPrice(db, price);
    }

    // Run backfill
    await fullBackfillWorkflow(
      golden.input.channels.map(c => c.id),
      { maxAgeDays: 365 }
    );

    // Compare outputs
    const mentions = await getAllMentions(db);
    expect(mentions).toMatchObject(golden.expected.mentions);

    const outcomes = await getAllOutcomes(db);
    expect(outcomes).toMatchObject(golden.expected.outcomes);

    const stats = await getChannelStats(db);
    for (const expected of golden.expected.channelStats) {
      const actual = stats.find(s => s.channelId === expected.channelId);
      expect(actual?.accuracy30d).toBeCloseTo(expected.accuracy30d, 4);
    }
  });
});
```
