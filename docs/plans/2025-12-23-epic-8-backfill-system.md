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
```typescript
async function fullBackfillWorkflow(
  channelIds: string[],
  options: BackfillOptions
): Promise<void> {
  // Phase 1: Backfill all channels (parallel, limited concurrency)
  const channelResults = await Promise.all(
    channelIds.map(id =>
      executeChild(backfillChannelWorkflow, { channelId: id, options })
    )
  );

  // Collect all tickers found
  const allTickers = new Set<string>();
  channelResults.forEach(r => r.tickersFound.forEach(t => allTickers.add(t)));

  // Always include baseline tickers
  ['SPY', 'QQQ', 'VXX'].forEach(t => allTickers.add(t));

  // Phase 2: Backfill prices for all tickers
  const priceRange = calculatePriceRange(channelResults);
  await Promise.all(
    [...allTickers].map(ticker =>
      executeChild(backfillPricesWorkflow, {
        ticker,
        startDate: priceRange.start,
        endDate: priceRange.end
      })
    )
  );

  // Phase 3: Validate all mature mentions
  await executeChild(backfillValidationWorkflow, { scope: 'all' });
}
```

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

### Concurrency Limits
- Channel backfills: max 3 concurrent (rate limiting)
- Price fetches: max 5 concurrent (Tiingo API limits)
- Video processing: sequential within channel (transcript/LLM)

### Error Handling
- Retry transient failures (network, API limits)
- Checkpoint before each batch
- Failed jobs retain last_checkpoint for resume
- Alert on repeated failures (same video/ticker)

### Idempotency
- Check video exists before processing
- Check price exists before fetching
- Check outcome exists before validating
- Safe to re-run any workflow
