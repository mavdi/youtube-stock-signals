# Epic 1: Ingestion & Extraction

## Overview

Complete the ingestion and extraction pipeline with ticker normalization, enhanced extraction fields, validation for edge cases, channel metadata, and unknown ticker handling.

**Status:** ~70% complete → targeting 100%

**Dependencies:** None (foundational layer)

---

## E1.1: Ticker Normalization

### Problem

- Historical ticker changes (FB → META, TWTR → X)
- BTC, ETH extracted but we want US equities only
- Potential typos or non-standard symbols from LLM

**Note:** GOOG and GOOGL are intentionally kept separate - they are different share classes (Class C vs Class A) with different prices and voting rights.

### Solution

Two-layer approach:

1. **Alias map** - Static config for known aliases
2. **Tiingo valid ticker cache** - Full list of supported tickers, refreshed weekly

### Schema

```sql
-- Valid tickers from Tiingo
CREATE TABLE IF NOT EXISTS valid_tickers (
  ticker TEXT PRIMARY KEY,
  name TEXT,
  exchange TEXT,
  asset_type TEXT,
  start_date TEXT,
  end_date TEXT,
  fetched_at TEXT NOT NULL
);

-- Unknown tickers for review
CREATE TABLE IF NOT EXISTS unknown_tickers (
  ticker TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL,
  occurrences INTEGER DEFAULT 1,
  resolved INTEGER DEFAULT 0,  -- 0=pending, 1=added to alias, 2=ignored
  resolved_to TEXT  -- if mapped to valid ticker
);
```

### Alias Map

Static configuration file `src/config/ticker-aliases.ts`:

```typescript
export const TICKER_ALIASES: Record<string, string> = {
  // Historical ticker changes only - not share class variants
  FB: 'META',      // Facebook → Meta rebrand (2021)
  TWTR: 'X',       // Twitter → X rebrand (2023)
  // Add as discovered from unknown_tickers review
};

// Note: Do NOT add GOOGL → GOOG. They are different share classes:
// - GOOG: Class C (no voting rights)
// - GOOGL: Class A (voting rights)
```

### Tiingo Cache Refresh

**Source:** https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip

**Workflow:**
1. Download ZIP file (no auth required)
2. Parse CSV
3. Upsert to `valid_tickers` table
4. Filter to `asset_type = 'Stock'` and US exchanges
5. Run weekly via Temporal scheduled workflow

### Normalization Function

```typescript
interface NormalizeResult {
  original: string;
  normalized: string;
  valid: boolean;
  isEquity: boolean;
  exchange?: string;
}

function normalizeTicker(ticker: string): NormalizeResult {
  const upper = ticker.toUpperCase();

  // Step 1: Apply alias map
  const afterAlias = TICKER_ALIASES[upper] ?? upper;

  // Step 2: Lookup in valid_tickers
  const tickerInfo = lookupValidTicker(afterAlias);

  if (!tickerInfo) {
    // Unknown ticker - log for review
    logUnknownTicker(afterAlias);
    return { original: ticker, normalized: afterAlias, valid: false, isEquity: false };
  }

  const isEquity = tickerInfo.asset_type === 'Stock';

  return {
    original: ticker,
    normalized: afterAlias,
    valid: true,
    isEquity,
    exchange: tickerInfo.exchange
  };
}
```

### Tests

- `normalizeTicker("AAPL")` returns `{normalized: "AAPL", valid: true, isEquity: true}`
- `normalizeTicker("FB")` returns `{normalized: "META", valid: true, isEquity: true}` (alias applied)
- `normalizeTicker("GOOGL")` returns `{normalized: "GOOGL", valid: true, isEquity: true}` (kept separate from GOOG)
- `normalizeTicker("BTC")` returns `{valid: false, isEquity: false}` or `{isEquity: false}` if in Tiingo as crypto
- `normalizeTicker("XYZFAKE")` returns `{valid: false}`, logs to unknown_tickers
- Repeat unknown ticker increments `occurrences` count
- Tiingo cache refresh populates table correctly

---

## E1.2: Extraction Enhancement

### Problem

Current extraction only captures: ticker, sentiment, confidence, reasoning.

Missing: prediction claims, price targets, timeframes.

### Solution

Add optional fields for richer extraction. Data will be sparse but valuable when present.

### Schema Update

```sql
-- Core field for validation timing (set at extraction from video.published_at)
ALTER TABLE mentions ADD COLUMN mention_date TEXT NOT NULL;

-- Optional enrichment fields
ALTER TABLE mentions ADD COLUMN prediction TEXT;
ALTER TABLE mentions ADD COLUMN price_target REAL;
ALTER TABLE mentions ADD COLUMN timeframe TEXT;
```

### Mention Date Normalization

The `mention_date` is derived from video `published_at` at extraction time, normalized to market date:

```typescript
function normalizeToMarketDate(publishedAt: string): string {
  const dt = new Date(publishedAt);

  // Convert to ET (market timezone)
  const etDate = toTimezone(dt, 'America/New_York');

  // If published after market close (4pm ET), use next trading day
  // For simplicity in MVP: just use the calendar date
  return etDate.toISOString().split('T')[0];
}
```

**Rationale:** Storing `mention_date` explicitly on mentions (rather than deriving from video each time) ensures:
- Reproducible feature lookups
- No timezone ambiguity
- Faster queries (no join to videos table)
- Future flexibility for edge cases (e.g., video discusses "yesterday's close")

### Updated Extraction Schema

```typescript
export const extractionResultSchema = z.array(
  z.object({
    ticker: z.string().min(1).toUpperCase(),
    sentiment: z.enum(['bullish', 'bearish']),
    confidence: z.number().min(0).max(1),
    reasoning: z.string().optional(),
    prediction: z.string().optional(),      // NEW
    priceTarget: z.number().optional(),      // NEW
    timeframe: z.string().optional(),        // NEW
  })
);
```

### Updated Prompt

```typescript
export const EXTRACTION_SYSTEM_PROMPT = `You are a financial analyst assistant that extracts stock mentions and sentiment from YouTube video transcripts.

Your task is to identify:
1. Stock ticker symbols mentioned (use standard US market tickers)
2. Whether the speaker is bullish (positive/buy) or bearish (negative/sell) on each stock
3. How confident the speaker seems (0.0 = uncertain, 1.0 = very confident)
4. A brief reasoning for the sentiment
5. The specific prediction or claim if any (optional)
6. An explicit price target if mentioned (optional)
7. The timeframe for the prediction if mentioned (optional)

Rules:
- Only include stocks where the speaker expresses a clear opinion
- If a stock is mentioned without sentiment, skip it
- If sentiment is mixed or unclear, skip it
- Use uppercase ticker symbols (AAPL, not aapl)
- Confidence should reflect how strongly the speaker expresses their view
- prediction, priceTarget, and timeframe are optional - only include if explicitly stated`;

export const EXTRACTION_USER_PROMPT = (transcript: string) => `
Analyze this transcript and extract stock mentions with sentiment.

Respond with ONLY a valid JSON array. No other text.

Format:
[{
  "ticker": "AAPL",
  "sentiment": "bullish",
  "confidence": 0.85,
  "reasoning": "one sentence explanation",
  "prediction": "expects to reach $200 by end of year",
  "priceTarget": 200,
  "timeframe": "by end of year"
}]

If no stocks with clear sentiment are mentioned, respond with: []

Transcript:
---
${transcript}
---`;
```

### Notes

- `prediction`, `priceTarget`, `timeframe` are all nullable
- Expected to be sparse - most extractions won't have these
- No aggregations/features built on these fields in V1

### Future Improvement (E1.2.1)

- Normalize timeframe to days for ML features
- Parse prediction for directional magnitude

### Tests

- Extraction with all fields populated returns complete object
- Extraction without optional fields returns nulls
- Price target parsed as number, not string
- Invalid price target (e.g., "around 200") handled gracefully

---

## E1.3: Extraction Validation

### Problem

- Very long transcripts (1-2 hour videos) may exceed LLM context
- Need to handle edge cases gracefully
- Low confidence extractions add noise

### Solution

Chunk long transcripts, extract in parallel, merge results.

### Chunking Strategy

Split on sentence boundaries to avoid cutting words or ticker symbols mid-token:

```typescript
const MAX_CHUNK_SIZE = 8000;  // characters
const OVERLAP_SENTENCES = 2;  // sentences to overlap between chunks

function chunkTranscript(transcript: string): string[] {
  if (transcript.length <= MAX_CHUNK_SIZE) {
    return [transcript];
  }

  // Split into sentences (handles ., !, ?)
  const sentences = transcript.split(/(?<=[.!?])\s+/);

  const chunks: string[] = [];
  let currentChunk: string[] = [];
  let currentLength = 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];

    if (currentLength + sentence.length > MAX_CHUNK_SIZE && currentChunk.length > 0) {
      // Save current chunk
      chunks.push(currentChunk.join(' ').trim());

      // Start new chunk with overlap (last N sentences from previous)
      const overlapStart = Math.max(0, currentChunk.length - OVERLAP_SENTENCES);
      currentChunk = currentChunk.slice(overlapStart);
      currentLength = currentChunk.join(' ').length;
    }

    currentChunk.push(sentence);
    currentLength += sentence.length + 1; // +1 for space
  }

  // Don't forget the last chunk
  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join(' ').trim());
  }

  return chunks;
}
```

**Rationale:** Character-based chunking can split mid-word (e.g., "APP|LE" across chunks). Sentence-based chunking ensures clean breaks and meaningful overlap for context.

### Workflow Structure

```typescript
async function extractVideoWorkflow(videoId: string, transcript: string) {
  const chunks = chunkTranscript(transcript);

  if (chunks.length === 1) {
    // Short transcript - single extraction
    return await extractMentionsActivity(videoId, chunks[0]);
  }

  // Long transcript - parallel extraction
  const results = await Promise.all(
    chunks.map(chunk => extractMentionsActivity(videoId, chunk))
  );

  return mergeAndDedupe(results);
}
```

### Merge Logic

```typescript
interface MergeConflict {
  ticker: string;
  sentiments: Array<{sentiment: string; confidence: number}>;
}

function mergeAndDedupe(results: ExtractionResult[]): ExtractionResult {
  const byTicker = new Map<string, Array<ExtractedMention>>();

  // Group by ticker
  for (const result of results) {
    for (const mention of result) {
      const existing = byTicker.get(mention.ticker) ?? [];
      existing.push(mention);
      byTicker.set(mention.ticker, existing);
    }
  }

  const merged: ExtractedMention[] = [];
  const conflicts: MergeConflict[] = [];

  for (const [ticker, mentions] of byTicker) {
    if (mentions.length === 1) {
      merged.push(mentions[0]);
      continue;
    }

    // Multiple mentions of same ticker
    const sentiments = new Set(mentions.map(m => m.sentiment));

    if (sentiments.size === 1) {
      // Same sentiment - take highest confidence
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
    } else {
      // Conflicting sentiment - higher confidence wins, log conflict
      const best = mentions.reduce((a, b) =>
        a.confidence > b.confidence ? a : b
      );
      merged.push(best);
      conflicts.push({
        ticker,
        sentiments: mentions.map(m => ({
          sentiment: m.sentiment,
          confidence: m.confidence
        }))
      });
    }
  }

  if (conflicts.length > 0) {
    logSentimentConflicts(conflicts);
  }

  return merged;
}
```

### Confidence Threshold

```typescript
const MIN_CONFIDENCE = 0.3;

function filterLowConfidence(mentions: ExtractedMention[]): ExtractedMention[] {
  return mentions.filter(m => m.confidence >= MIN_CONFIDENCE);
}
```

### Error Handling

| Scenario | Action |
|----------|--------|
| Single chunk fails | Return empty for that chunk, continue others |
| All chunks fail | Mark video for retry, return empty |
| Non-English detected | Log warning, attempt extraction anyway |
| Empty result | Mark video as `no_mentions` (valid state, not error) |

### Tests

- Short transcript (<8k chars): no chunking, single extraction
- Long transcript (20k chars): chunked into 3 segments
- Same ticker in multiple chunks: highest confidence kept
- Conflicting sentiment: higher confidence wins, conflict logged
- All chunks fail: video marked for retry, returns empty
- Confidence 0.25 extraction: filtered out
- Confidence 0.35 extraction: kept

---

## E1.4: Channel Metadata

### Problem

Channels table only has id, name, added_at. Missing subscriber count, video count for weighting/analysis.

### Solution

Fetch metadata via yt-dlp (already in use), refresh weekly.

### Schema Update

```sql
ALTER TABLE channels ADD COLUMN subscriber_count INTEGER;
ALTER TABLE channels ADD COLUMN video_count INTEGER;
ALTER TABLE channels ADD COLUMN description TEXT;
ALTER TABLE channels ADD COLUMN metadata_updated_at TEXT;
```

### yt-dlp Commands

```bash
# Get subscriber count + description (fetch 1 video for metadata)
yt-dlp -j --flat-playlist --playlist-items 1:1 \
  "https://www.youtube.com/channel/{channelId}"

# Get video count (fast, IDs only)
yt-dlp --flat-playlist --print id \
  "https://www.youtube.com/channel/{channelId}/videos" | wc -l
```

### Activity Implementation

```typescript
interface ChannelMetadata {
  subscriberCount: number | null;
  videoCount: number | null;
  description: string | null;
}

async function fetchChannelMetadata(channelId: string): Promise<ChannelMetadata> {
  // Get subscriber count and description
  const metadataJson = await execYtDlp([
    '-j', '--flat-playlist', '--playlist-items', '1:1',
    `https://www.youtube.com/channel/${channelId}`
  ]);

  const metadata = JSON.parse(metadataJson);
  const subscriberCount = metadata.channel_follower_count ?? null;
  const description = metadata.description ?? null;

  // Get video count
  const videoIds = await execYtDlp([
    '--flat-playlist', '--print', 'id',
    `https://www.youtube.com/channel/${channelId}/videos`
  ]);
  const videoCount = videoIds.trim().split('\n').filter(Boolean).length;

  return { subscriberCount, videoCount, description };
}
```

### Refresh Strategy

- Fetch on channel add
- Refresh weekly via Temporal scheduled workflow
- Part of backfill workflow for new channels

### Tests

- Fetch metadata for known channel returns valid counts
- Missing metadata (private channel) returns nulls, not error
- Refresh updates existing values with new timestamp
- Video count matches actual channel video count

---

## E1.5: Unknown Ticker Handling

### Problem

LLM may extract tickers that:
- Don't exist in Tiingo
- Are non-US equities
- Are hallucinations or typos

Need visibility into these without losing data.

### Solution

Log unknown tickers to review table, still save mention with original ticker.

### Schema

(Already defined in E1.1)

```sql
CREATE TABLE IF NOT EXISTS unknown_tickers (
  ticker TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL,
  occurrences INTEGER DEFAULT 1,
  resolved INTEGER DEFAULT 0,  -- 0=pending, 1=added to alias, 2=ignored
  resolved_to TEXT  -- if mapped to valid ticker
);
```

### Logging Function

```typescript
async function logUnknownTicker(ticker: string): Promise<void> {
  const db = getDatabase();

  db.run(`
    INSERT INTO unknown_tickers (ticker, first_seen_at, occurrences)
    VALUES (?, datetime('now'), 1)
    ON CONFLICT(ticker) DO UPDATE SET occurrences = occurrences + 1
  `, [ticker]);
}
```

### Review Process

Query pending unknowns:

```sql
-- Top unknown tickers by frequency
SELECT ticker, occurrences, first_seen_at
FROM unknown_tickers
WHERE resolved = 0
ORDER BY occurrences DESC
LIMIT 20;

-- Recently seen unknowns
SELECT * FROM unknown_tickers
WHERE resolved = 0
ORDER BY first_seen_at DESC
LIMIT 20;
```

Resolution actions:

| Finding | Action |
|---------|--------|
| Valid ticker missing from Tiingo | Refresh Tiingo cache |
| Old symbol (e.g., FB) | Add to alias map, set `resolved=1, resolved_to='META'` |
| Non-equity (crypto, forex) | Set `resolved=2` (ignored) |
| LLM hallucination | Set `resolved=2` (ignored) |

### Integration with Extraction

```typescript
async function processExtraction(videoId: string, mentions: ExtractedMention[]) {
  for (const mention of mentions) {
    const normalized = normalizeTicker(mention.ticker);

    // Save mention regardless of validity (don't lose data)
    await saveMention({
      ...mention,
      ticker: normalized.normalized,
      // Could add: is_valid_ticker: normalized.valid
    });

    // Unknown ticker already logged by normalizeTicker()
  }
}
```

### Tests

- Unknown ticker logged on first occurrence with count=1
- Repeat occurrence increments count to 2
- Resolved ticker (resolved=1 or 2) not re-logged
- Query returns only pending unknowns (resolved=0)
- Mention still saved even if ticker is unknown

---

## Summary

| Phase | Key Deliverables |
|-------|------------------|
| E1.1 | `valid_tickers` table, `unknown_tickers` table, alias map, `normalizeTicker()` function, Tiingo refresh workflow |
| E1.2 | Schema migration (mention_date, prediction, price_target, timeframe), `normalizeToMarketDate()`, updated prompts |
| E1.3 | `chunkTranscript()` with sentence boundaries, parallel extraction workflow, `mergeAndDedupe()`, confidence filtering |
| E1.4 | Schema migration (subscriber_count, video_count, description), `fetchChannelMetadata()` activity, refresh workflow |
| E1.5 | `logUnknownTicker()` function, review queries, resolution process |

## Execution Order

1. E1.1 first - normalization is foundational
2. E1.2 second - schema changes before extraction changes
3. E1.4 can parallel with E1.2 - independent
4. E1.3 after E1.2 - builds on extraction
5. E1.5 integrated throughout - logging happens in E1.1 normalization
