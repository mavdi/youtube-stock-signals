# Foundation Fixes Plan

**Created:** 2025-12-22
**Goal:** Development foundation — fix critical + high priority issues in focus areas
**Scope:** ~36 issues across 4 batches
**Focus Areas:** Channel/video ingestion, Price/outcome tracking, ML features & scoring
**Out of Scope:** LLM extraction improvements, medium/low severity issues outside focus areas

## Overview

| Batch | Focus | Issues | Dependencies |
|-------|-------|--------|--------------|
| 1 | Foundation | 4 | None |
| 2 | Security | 3 | Batch 1 |
| 3 | Data Integrity | 5 | Batch 1, 2 |
| 4 | Edge Cases & Tests | 5 + tests | Batch 1-3 |

## Success Criteria

- All 88+ tests pass (currently 2 failing)
- No command injection vectors
- No API keys in workflow parameters
- Backfill creates valid mention-outcome relationships
- Date arithmetic works at month boundaries
- Weekend prices resolve to nearest trading day

---

## Batch 1: Foundation

**Goal:** Fix the base layer that everything else depends on.

### Task 1.1: Add CASCADE Constraints to Foreign Keys

**Issue:** Foreign keys lack `ON DELETE CASCADE` — deleting a channel leaves orphaned videos, mentions, outcomes.

**File:** `src/lib/db.ts`

**Changes:**
1. Update `videos` table foreign key:
   ```sql
   FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
   ```

2. Update `mentions` table foreign key:
   ```sql
   FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
   ```

3. Update `outcomes` table foreign key:
   ```sql
   FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
   ```

4. Update `features` table foreign key:
   ```sql
   FOREIGN KEY (mention_id) REFERENCES mentions(id) ON DELETE CASCADE
   ```

**Note:** SQLite requires recreating tables to modify foreign keys. Use a migration approach:
1. Create new tables with correct constraints
2. Copy data from old tables
3. Drop old tables
4. Rename new tables

**Verification:**
```bash
npm test -- --grep "cascade"
```
Add test: Delete a channel, verify its videos are also deleted.

---

### Task 1.2: Add Input Validation at Database Boundary

**Issue:** `saveVideo`, `saveMentions`, `saveOutcome` don't validate with Zod before insert.

**File:** `src/activities/db.ts`

**Changes:**

1. Import schemas at top of file:
   ```typescript
   import { videoSchema, mentionSchema, outcomeSchema, featureSchema } from '../lib/schema.js';
   ```

2. Add validation to `saveVideo`:
   ```typescript
   export async function saveVideo(video: Video): Promise<void> {
     videoSchema.parse(video); // Throws if invalid
     // ... existing insert logic
   }
   ```

3. Add validation to `saveMentions`:
   ```typescript
   export async function saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<void> {
     for (const mention of mentions) {
       mentionSchema.omit({ id: true }).parse(mention);
     }
     // ... existing insert logic
   }
   ```

4. Add validation to `saveOutcome`:
   ```typescript
   export async function saveOutcome(outcome: Omit<Outcome, 'id'>): Promise<void> {
     outcomeSchema.omit({ id: true }).parse(outcome);
     // ... existing insert logic
   }
   ```

5. Add validation to `saveFeatures`:
   ```typescript
   export async function saveFeatures(features: Omit<Feature, 'id'>[]): Promise<void> {
     for (const feature of features) {
       featureSchema.omit({ id: true }).parse(feature);
     }
     // ... existing insert logic
   }
   ```

**Verification:**
```bash
npm test -- --grep "validation"
```
Add tests: Pass invalid data (null required fields, wrong types), expect ZodError.

---

### Task 1.3: Fix Test Isolation (Failing Tests)

**Issue:** `env.test.ts` fails because `.env` file overrides defaults; test expects `mistral`, env has `llama3.2:3b`.

**File:** `src/__tests__/config/env.test.ts`

**Changes:**

1. Add proper environment isolation at top of test file:
   ```typescript
   import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

   describe('env config', () => {
     const originalEnv = process.env;

     beforeEach(() => {
       vi.resetModules();
       process.env = { ...originalEnv };
       // Clear all relevant env vars to test defaults
       delete process.env.OLLAMA_HOST;
       delete process.env.OLLAMA_MODEL;
       delete process.env.TIINGO_API_KEY;
       delete process.env.ACCURACY_CHECK_DAYS;
       delete process.env.ACCURACY_THRESHOLD_PCT;
     });

     afterEach(() => {
       process.env = originalEnv;
     });

     // ... existing tests
   });
   ```

2. Also check if dotenv is being auto-loaded and mock it if needed.

**Verification:**
```bash
npm test -- src/__tests__/config/env.test.ts
```
Test should pass regardless of `.env` contents.

---

### Task 1.4: Audit Zod Schema Completeness

**Issue:** Some schemas allow `null` where empty string would cause issues downstream.

**File:** `src/lib/schema.ts`

**Changes:**

1. Review each schema and ensure required string fields reject empty strings:
   ```typescript
   // Before
   ticker: z.string()

   // After
   ticker: z.string().min(1)
   ```

2. Fields to check:
   - `channelSchema.id` — should be `.min(1)`
   - `channelSchema.name` — should be `.min(1)`
   - `videoSchema.id` — should be `.min(1)`
   - `videoSchema.channelId` — should be `.min(1)`
   - `videoSchema.title` — should be `.min(1)`
   - `mentionSchema.ticker` — should be `.min(1)` and `.toUpperCase()`
   - `mentionSchema.videoId` — should be `.min(1)`

3. Ensure confidence is properly bounded:
   ```typescript
   confidence: z.number().min(0).max(1)
   ```

**Verification:**
```bash
npm test -- --grep "schema"
```
Add tests: Empty string for required fields throws ZodError.

---

## Batch 2: Security

**Goal:** Eliminate security vulnerabilities before scaling up channel ingestion.

### Task 2.1: Fix Command Injection in yt-dlp Calls

**Issue:** `channelId` and `videoId` are concatenated directly into shell commands.

**File:** `src/activities/youtube.ts`

**Changes:**

1. Add validation helper at top of file:
   ```typescript
   const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

   function validateYouTubeId(id: string, type: 'channel' | 'video'): void {
     if (!YOUTUBE_ID_REGEX.test(id)) {
       throw new Error(`Invalid YouTube ${type} ID: ${id}`);
     }
   }
   ```

2. Update `listChannelVideos` (around line 65):
   ```typescript
   export async function listChannelVideos(
     channelId: string,
     maxVideos: number
   ): Promise<YouTubeVideo[]> {
     validateYouTubeId(channelId, 'channel');
     // ... rest of function
   }
   ```

3. Update `listChannelVideosInRange` (around line 107):
   ```typescript
   export async function listChannelVideosInRange(
     channelId: string,
     startDate: string,
     endDate: string,
     maxVideos: number
   ): Promise<YouTubeVideo[]> {
     validateYouTubeId(channelId, 'channel');
     // ... rest of function
   }
   ```

4. Update `getVideoTranscript` (around line 152):
   ```typescript
   export async function getVideoTranscript(videoId: string): Promise<{
     videoId: string;
     text: string | null;
   }> {
     validateYouTubeId(videoId, 'video');
     // ... rest of function
   }
   ```

**Alternative (more secure):** Replace `exec` with `execFile` and pass arguments as array:
```typescript
import { execFile } from 'child_process';
const execFileAsync = promisify(execFile);

// Instead of:
const cmd = `yt-dlp --dump-json "${url}"`;
await execAsync(cmd);

// Use:
await execFileAsync('yt-dlp', ['--dump-json', url]);
```

**Verification:**
```bash
npm test -- --grep "injection"
```
Add test: Call with `channelId: '; rm -rf /'` throws validation error.

---

### Task 2.2: Remove API Key from Workflow Parameters

**Issue:** `fetchDailyPrices` takes `apiKey` as parameter — stored in Temporal workflow history.

**Files:**
- `src/activities/tiingo.ts`
- `src/workflows/trackPrices.ts`
- `src/workflows/backfill.ts`

**Changes:**

1. Update `src/activities/tiingo.ts`:
   ```typescript
   import { getConfig } from '../config/env.js';

   export async function fetchDailyPrices(
     tickers: string[],
     date: string
     // Remove apiKey parameter
   ): Promise<Price[]> {
     const config = getConfig();
     const apiKey = config.tiingoApiKey;

     if (!apiKey) {
       throw new Error('TIINGO_API_KEY not configured');
     }
     // ... rest of function using apiKey from config
   }
   ```

2. Update `src/workflows/trackPrices.ts` — remove apiKey from activity calls:
   ```typescript
   // Before
   const prices = await activities.fetchDailyPrices(tickers, date, apiKey);

   // After
   const prices = await activities.fetchDailyPrices(tickers, date);
   ```

3. Update `src/workflows/backfill.ts` — same pattern, remove apiKey parameter.

4. Update any activity type definitions that include apiKey.

**Verification:**
```bash
grep -r "apiKey" src/workflows/
```
Should return no matches in workflow files (only in activities reading from config).

---

### Task 2.3: Add Startup Validation for Required Environment Variables

**Issue:** Missing API keys only discovered at runtime during activity execution.

**File:** `src/worker.ts`

**Changes:**

1. Add validation function:
   ```typescript
   function validateRequiredEnv(): void {
     const required = ['TIINGO_API_KEY'];
     const missing = required.filter(key => !process.env[key]);

     if (missing.length > 0) {
       throw new Error(
         `Missing required environment variables: ${missing.join(', ')}`
       );
     }
   }
   ```

2. Call at worker startup (before creating worker):
   ```typescript
   async function main() {
     validateRequiredEnv();
     // ... rest of worker setup
   }
   ```

**Verification:**
```bash
# Unset TIINGO_API_KEY and try to start worker
unset TIINGO_API_KEY && npm run worker
```
Should exit immediately with clear error message.

---

## Batch 3: Data Integrity

**Goal:** Prevent corrupted data in price tracking and ML features.

### Task 3.1: Fix Backfill Placeholder Mention IDs

**Issue:** `src/workflows/backfill.ts` uses `i + 1` as mentionId — corrupts outcome-to-mention relationships.

**Files:**
- `src/activities/db.ts`
- `src/workflows/backfill.ts`

**Changes:**

1. Update `saveMentions` to return inserted IDs in `src/activities/db.ts`:
   ```typescript
   export async function saveMentions(
     mentions: Omit<Mention, 'id'>[]
   ): Promise<number[]> {
     const ids: number[] = [];

     for (const mention of mentions) {
       mentionSchema.omit({ id: true }).parse(mention);
       const result = insertMentionStmt.run(mention);
       ids.push(result.lastInsertRowid as number);
     }

     return ids;
   }
   ```

2. Update workflow to use returned IDs in `src/workflows/backfill.ts`:
   ```typescript
   // Before
   await activities.saveMentions(mentions);
   for (let i = 0; i < extractedMentions.length; i++) {
     await activities.saveOutcome({
       mentionId: i + 1, // WRONG
       // ...
     });
   }

   // After
   const mentionIds = await activities.saveMentions(mentions);
   for (let i = 0; i < extractedMentions.length; i++) {
     await activities.saveOutcome({
       mentionId: mentionIds[i],
       // ...
     });
   }
   ```

3. Update type definitions for `saveMentions` activity.

**Verification:**
```bash
npm test -- --grep "backfill"
```
Add test: Run backfill, query `outcomes` table, verify each `mention_id` exists in `mentions` table.

---

### Task 3.2: Fix Date Arithmetic at Month Boundaries

**Issue:** `addDays()` incorrectly handles month boundaries (Jan 31 + 14 becomes invalid).

**File:** `src/lib/scoring.ts`

**Changes:**

1. Fix the `addDays` function:
   ```typescript
   export function addDays(dateStr: string, days: number): string {
     // Parse as UTC to avoid timezone issues
     const [year, month, day] = dateStr.split('-').map(Number);
     const date = new Date(Date.UTC(year, month - 1, day));

     // Add days using milliseconds (more reliable than setDate)
     const msPerDay = 24 * 60 * 60 * 1000;
     const newDate = new Date(date.getTime() + days * msPerDay);

     // Format back to YYYY-MM-DD
     return newDate.toISOString().split('T')[0];
   }
   ```

**Verification:**
```bash
npm test -- --grep "addDays"
```
Add tests:
- `addDays('2024-01-31', 14)` returns `'2024-02-14'`
- `addDays('2024-02-28', 1)` returns `'2024-02-29'` (leap year)
- `addDays('2023-02-28', 1)` returns `'2023-03-01'` (non-leap year)
- `addDays('2024-12-31', 1)` returns `'2025-01-01'`

---

### Task 3.3: Add Weekend/Holiday Price Handling

**Issue:** `fetchDailyPrices` returns empty for weekends; workflows don't handle this.

**Files:**
- `src/lib/scoring.ts` (add helper)
- `src/activities/tiingo.ts` (use helper)

**Changes:**

1. Add trading day helper in `src/lib/scoring.ts`:
   ```typescript
   /**
    * Find the nearest trading day (weekdays only).
    * If date is Saturday, returns Friday. If Sunday, returns Friday.
    * Does not handle market holidays (would require holiday calendar).
    */
   export function findNearestTradingDay(dateStr: string): string {
     const [year, month, day] = dateStr.split('-').map(Number);
     const date = new Date(Date.UTC(year, month - 1, day));
     const dayOfWeek = date.getUTCDay();

     if (dayOfWeek === 0) {
       // Sunday -> Friday (subtract 2 days)
       return addDays(dateStr, -2);
     } else if (dayOfWeek === 6) {
       // Saturday -> Friday (subtract 1 day)
       return addDays(dateStr, -1);
     }

     return dateStr;
   }
   ```

2. Use in `fetchDailyPrices` or in the calling workflow to adjust dates before fetching.

**Verification:**
```bash
npm test -- --grep "trading"
```
Add tests:
- `findNearestTradingDay('2024-12-21')` (Saturday) returns `'2024-12-20'`
- `findNearestTradingDay('2024-12-22')` (Sunday) returns `'2024-12-20'`
- `findNearestTradingDay('2024-12-20')` (Friday) returns `'2024-12-20'`

---

### Task 3.4: Fix Video Date Filtering Race Condition

**Issue:** Date comparison uses string comparison — timezone issues cause missed or duplicate videos.

**File:** `src/workflows/scrapeChannel.ts`

**Changes:**

1. Normalize dates to UTC midnight before comparison:
   ```typescript
   function normalizeToUTCDate(dateStr: string): string {
     // Handles both ISO strings and date-only strings
     const date = new Date(dateStr);
     return date.toISOString().split('T')[0];
   }
   ```

2. Use normalized comparison:
   ```typescript
   // Before
   const newVideos = videos.filter(v => v.publishedAt > latestDate);

   // After
   const latestDateNormalized = normalizeToUTCDate(latestDate);
   const newVideos = videos.filter(v =>
     normalizeToUTCDate(v.publishedAt) > latestDateNormalized
   );
   ```

**Verification:**
```bash
npm test -- --grep "date filter"
```
Add test: Video with `publishedAt: '2024-12-21T23:00:00-08:00'` (PT) is correctly compared against UTC date.

---

### Task 3.5: Add Check Date Validation

**Issue:** `accuracyCheckDays` could be negative or zero, causing invalid behavior.

**File:** `src/config/env.ts`

**Changes:**

1. Add validation in config loading:
   ```typescript
   const accuracyCheckDays = parseInt(process.env.ACCURACY_CHECK_DAYS || '14', 10);
   if (accuracyCheckDays <= 0) {
     throw new Error('ACCURACY_CHECK_DAYS must be a positive integer');
   }

   const accuracyThresholdPct = parseFloat(process.env.ACCURACY_THRESHOLD_PCT || '2');
   if (accuracyThresholdPct < 0) {
     throw new Error('ACCURACY_THRESHOLD_PCT must be non-negative');
   }
   ```

**Verification:**
```bash
npm test -- --grep "config validation"
```
Add tests:
- `ACCURACY_CHECK_DAYS=0` throws error
- `ACCURACY_CHECK_DAYS=-5` throws error
- `ACCURACY_THRESHOLD_PCT=-1` throws error

---

## Batch 4: Edge Cases & Tests

**Goal:** Harden focus areas with proper edge case handling and test coverage.

### Task 4.1: Fix NaN in Pearson Correlation

**Issue:** Returns `NaN` when input arrays have zero variance.

**File:** `src/lib/features.ts`

**Changes:**

1. Add variance check in `pearsonCorrelation`:
   ```typescript
   export function pearsonCorrelation(x: number[], y: number[]): number {
     if (x.length !== y.length || x.length === 0) {
       return 0;
     }

     const n = x.length;
     const sumX = x.reduce((a, b) => a + b, 0);
     const sumY = y.reduce((a, b) => a + b, 0);
     const sumXY = x.reduce((total, xi, i) => total + xi * y[i], 0);
     const sumX2 = x.reduce((total, xi) => total + xi * xi, 0);
     const sumY2 = y.reduce((total, yi) => total + yi * yi, 0);

     const numerator = n * sumXY - sumX * sumY;
     const denominator = Math.sqrt(
       (n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY)
     );

     // Handle zero variance (all values identical)
     if (denominator === 0) {
       return 0;
     }

     return numerator / denominator;
   }
   ```

**Verification:**
```bash
npm test -- --grep "pearson"
```
Add tests:
- `pearsonCorrelation([1,1,1,1], [2,2,2,2])` returns `0`
- `pearsonCorrelation([1,2,3], [1,2,3])` returns `1`
- `pearsonCorrelation([1,2,3], [3,2,1])` returns `-1`

---

### Task 4.2: Skip LLM for Empty/Short Transcripts

**Issue:** Very short transcripts waste LLM calls and produce unreliable results.

**File:** `src/activities/ollama.ts`

**Changes:**

1. Add early return for short transcripts:
   ```typescript
   const MIN_TRANSCRIPT_LENGTH = 100;

   export async function extractMentionsFromTranscript(
     videoId: string,
     transcript: string
   ): Promise<ExtractionResult> {
     // Skip very short transcripts
     if (transcript.length < MIN_TRANSCRIPT_LENGTH) {
       console.log(`Skipping LLM extraction for ${videoId}: transcript too short (${transcript.length} chars)`);
       return [];
     }

     // ... rest of function
   }
   ```

**Verification:**
```bash
npm test -- --grep "short transcript"
```
Add test: Transcript with 50 chars returns `[]` without calling Ollama.

---

### Task 4.3: Guard Against Division by Zero in Features

**Issue:** `calculateAverageReturn()` and similar functions may divide by zero.

**File:** `src/lib/features.ts`

**Changes:**

1. Add guards to all calculation functions:
   ```typescript
   export function calculateAverageReturn(returns: number[]): number {
     if (returns.length === 0) {
       return 0;
     }
     return returns.reduce((a, b) => a + b, 0) / returns.length;
   }

   export function calculateWinRate(outcomes: boolean[]): number {
     if (outcomes.length === 0) {
       return 0;
     }
     const wins = outcomes.filter(o => o).length;
     return wins / outcomes.length;
   }

   // Apply similar guards to all functions that divide
   ```

**Verification:**
```bash
npm test -- --grep "empty array"
```
Add tests for each function with empty array input.

---

### Task 4.4: Add Missing Test Coverage

**File:** Create `src/__tests__/integration/edge-cases.test.ts`

**Tests to add:**

1. **Video with no transcript:**
   ```typescript
   it('handles video with no available transcript', async () => {
     // Mock getVideoTranscript to return null
     // Run extractVideoWorkflow
     // Verify video marked as processed, no mentions created
   });
   ```

2. **Channel with zero videos in date range:**
   ```typescript
   it('handles channel with no new videos', async () => {
     // Mock listChannelVideos to return []
     // Run scrapeChannelWorkflow
     // Verify completes successfully with 0 videos
   });
   ```

3. **Concurrent workflow execution:**
   ```typescript
   it('handles concurrent scrapes of same channel', async () => {
     // Start two scrapeChannelWorkflow for same channel
     // Verify no duplicate videos created
   });
   ```

4. **Mention with missing outcome:**
   ```typescript
   it('handles price fetch failure gracefully', async () => {
     // Mock fetchDailyPrices to throw
     // Run trackPricesWorkflow
     // Verify mention exists but outcome is not created
   });
   ```

5. **Feature calculation with single data point:**
   ```typescript
   it('calculates features with single mention', async () => {
     // Create channel with one video, one mention
     // Run buildFeaturesWorkflow
     // Verify features calculated (even if correlation is 0)
   });
   ```

**Verification:**
```bash
npm test -- src/__tests__/integration/edge-cases.test.ts
```
All new tests pass.

---

## Execution Instructions

Run each batch in a separate session using `/superpowers:execute-plan`.

Between batches:
```bash
npm test
npm run build
```

All tests must pass before proceeding to next batch.

## Post-Completion

After all batches complete:
1. Run full test suite
2. Start worker and run a test scrape
3. Verify data integrity in SQLite
4. Consider running backfill on a small date range to test full pipeline
