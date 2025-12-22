# YouTube Sentiment Pipeline Design

## Overview

An end-to-end system for scraping YouTube transcripts from financial channels, extracting stock sentiment via LLM, tracking prediction accuracy, and computing features for ML model training.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        TEMPORAL ORCHESTRATION                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  1. SCRAPER          2. EXTRACTOR        3. PRICE TRACKER       │
│  ┌──────────┐        ┌──────────┐        ┌──────────────┐       │
│  │ yt-dlp   │──────▶│ Ollama   │──────▶│ Tiingo       │       │
│  │ hourly   │        │ Mistral  │        │ daily close  │       │
│  └──────────┘        └──────────┘        └──────────────┘       │
│       │                   │                    │                 │
│       ▼                   ▼                    ▼                 │
│  ┌─────────────────────────────────────────────────────┐        │
│  │                    SQLite                            │        │
│  └─────────────────────────────────────────────────────┘        │
│                              │                                   │
│                              ▼                                   │
│  4. ACCURACY SCORER      5. FEATURE BUILDER                     │
│  ┌──────────────┐        ┌──────────────┐                       │
│  │ 14-day check │        │ rolling      │───▶ ML-ready output   │
│  │ 2% threshold │        │ aggregations │                       │
│  └──────────────┘        └──────────────┘                       │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

## Key Decisions

| Aspect | Decision |
|--------|----------|
| Orchestration | Temporal (TypeScript) |
| Scraping | yt-dlp, hourly, ~100 channels, staggered |
| LLM | Ollama + Mistral 7B, structured JSON extraction |
| Storage | SQLite |
| Market Data | Tiingo API |
| Accuracy | 2% move in predicted direction within 14 days |
| Features | Rolling windows (7d, 30d, 90d, 180d) |
| Testing | Temporal test framework + Vitest |
| Channel Config | JSON file |

## Data Model

### channels
| Column | Type | Description |
|--------|------|-------------|
| id | TEXT PK | YouTube channel ID |
| name | TEXT | Channel name |
| added_at | TIMESTAMP | When added to tracking |

### videos
| Column | Type | Description |
|--------|------|-------------|
| id | TEXT PK | YouTube video ID |
| channel_id | TEXT FK | Reference to channels |
| title | TEXT | Video title |
| published_at | TIMESTAMP | Video publish date |
| transcript | TEXT | Full transcript text |
| processed_at | TIMESTAMP | When Ollama processed it |

### mentions
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment ID |
| video_id | TEXT FK | Reference to videos |
| ticker | TEXT | Stock ticker (e.g., "AAPL") |
| sentiment | TEXT | "bullish" or "bearish" |
| confidence | REAL | 0.0 to 1.0 |
| reasoning | TEXT | LLM's explanation |
| extracted_at | TIMESTAMP | Extraction timestamp |

### prices
| Column | Type | Description |
|--------|------|-------------|
| ticker | TEXT | Stock ticker |
| date | DATE | Trading date |
| close | REAL | Closing price |
| PRIMARY KEY | (ticker, date) | |

### outcomes
| Column | Type | Description |
|--------|------|-------------|
| mention_id | INTEGER PK FK | Reference to mentions |
| price_at_video | REAL | Price on video publish date |
| price_at_check | REAL | Price 14 days later |
| pct_change | REAL | Percentage change |
| correct | BOOLEAN | Hit 2% threshold in right direction? |
| scored_at | TIMESTAMP | When scored |

### channel_features
| Column | Type | Description |
|--------|------|-------------|
| channel_id | TEXT | Reference to channels |
| date | DATE | Feature computation date |
| accuracy_7d | REAL | % correct calls in last 7 days |
| accuracy_30d | REAL | % correct calls in last 30 days |
| accuracy_90d | REAL | % correct calls in last 90 days |
| accuracy_180d | REAL | % correct calls in last 180 days |
| videos_7d | INTEGER | Videos published in last 7 days |
| videos_30d | INTEGER | Videos published in last 30 days |
| mentions_per_video_7d | REAL | Avg tickers per video (7d) |
| mentions_per_video_30d | REAL | Avg tickers per video (30d) |
| avg_confidence_7d | REAL | Average confidence score (7d) |
| confidence_accuracy_corr_30d | REAL | Confidence-accuracy correlation |
| accuracy_stddev_30d | REAL | Accuracy stability |
| sentiment_ratio_7d | REAL | Bullish / total mentions ratio |
| unique_tickers_7d | INTEGER | Distinct tickers mentioned (7d) |
| unique_tickers_30d | INTEGER | Distinct tickers mentioned (30d) |
| PRIMARY KEY | (channel_id, date) | |

## Project Structure

```
src/
├── workflows/
│   ├── scrapeChannels.ts      # Cron: hourly, iterates all channels
│   ├── scrapeChannel.ts       # Child: fetches videos for one channel
│   ├── extractVideo.ts        # Child: runs transcript through Ollama
│   ├── trackPrices.ts         # Cron: daily, fetches prices for active tickers
│   ├── scoreAccuracy.ts       # Cron: daily, scores videos from 14 days ago
│   ├── buildFeatures.ts       # Cron: daily, computes rolling aggregates
│   └── backfill.ts            # Manual trigger: historical data load
│
├── activities/
│   ├── youtube.ts             # yt-dlp wrapper: list videos, get transcript
│   ├── ollama.ts              # Call Mistral 7B, parse structured output
│   ├── tiingo.ts              # Fetch price data
│   ├── db.ts                  # SQLite read/write operations
│   └── features.ts            # Rolling window calculations
│
├── config/
│   └── channels.json          # List of channels to track
│
├── lib/
│   ├── schema.ts              # TypeScript types matching DB schema
│   └── prompts.ts             # Ollama prompt templates
│
└── __tests__/
    ├── activities/
    │   ├── youtube.test.ts
    │   ├── ollama.test.ts
    │   ├── tiingo.test.ts
    │   ├── db.test.ts
    │   └── features.test.ts
    │
    ├── workflows/
    │   ├── scrapeChannels.test.ts
    │   ├── extractVideo.test.ts
    │   ├── trackPrices.test.ts
    │   ├── scoreAccuracy.test.ts
    │   ├── buildFeatures.test.ts
    │   └── backfill.test.ts
    │
    └── fixtures/
        ├── transcripts/
        ├── ollama-responses/
        ├── prices/
        └── channels.json
```

## Workflows

### scrapeChannels (hourly cron)
- Reads `channels.json`
- Spawns `scrapeChannel` as child workflow for each channel (staggered 36s apart)
- Each child checks for new videos since last run
- For each new video, spawns `extractVideo` child workflow

### extractVideo (child workflow)
- Fetches transcript via yt-dlp
- Calls Ollama to extract tickers + sentiment
- Writes to `videos` and `mentions` tables

### trackPrices (daily cron)
- Queries all unique tickers from recent mentions
- Fetches daily close prices from Tiingo
- Stores in `prices` table

### scoreAccuracy (daily cron)
- Finds mentions from 14 days ago without outcomes
- Looks up price at video publish and 14 days later
- Calculates if 2% threshold was hit in predicted direction
- Writes to `outcomes` table

### buildFeatures (daily cron)
- For each channel, computes rolling window metrics
- Writes daily snapshot to `channel_features` table

### backfill (manual trigger)
- Takes channel + date range
- Fetches all videos in that range
- Runs through extractor
- Immediately fetches historical prices and scores accuracy

## Ollama Extraction

### Prompt Template
```
Analyze this YouTube video transcript about stocks/investing.

Extract ALL stock mentions with sentiment. For each mention, provide:
- ticker: The stock ticker symbol (e.g., AAPL, TSLA)
- sentiment: "bullish" or "bearish"
- confidence: 0.0 to 1.0 (how confident the speaker seems)
- reasoning: Brief explanation (1 sentence)

Respond ONLY with valid JSON array. If no stocks mentioned, return [].

Example output:
[{"ticker": "NVDA", "sentiment": "bullish", "confidence": 0.85, "reasoning": "Speaker recommends buying ahead of earnings"}]

Transcript:
---
${transcript}
---
```

### Parsing Strategy
1. Request JSON output from Ollama
2. Parse response, validate against expected schema
3. On parse failure: Retry once with "fix your JSON" follow-up
4. On second failure: Mark video as `extraction_failed`, continue
5. Normalize tickers (uppercase, strip whitespace)

## Error Handling

### Retry Configuration
```typescript
const activityOptions = {
  youtube: {
    startToCloseTimeout: '2m',
    retry: { maximumAttempts: 3, initialInterval: '30s', backoffCoefficient: 2 },
  },
  ollama: {
    startToCloseTimeout: '5m',
    retry: { maximumAttempts: 2, initialInterval: '10s' },
  },
  tiingo: {
    startToCloseTimeout: '30s',
    retry: { maximumAttempts: 5, initialInterval: '1m', maximumInterval: '10m' },
  },
  db: {
    startToCloseTimeout: '10s',
    retry: { maximumAttempts: 2 },
  },
};
```

### Failure Modes
| Failure | Handling |
|---------|----------|
| YouTube rate limit | Exponential backoff, continue with other channels |
| Video has no transcript | Mark as `no_transcript`, skip extraction |
| Ollama returns garbage | Retry once, then mark `extraction_failed` |
| Tiingo ticker not found | Log warning, skip that ticker's price |
| SQLite write fails | Retry, alert if persistent |
| Workflow crashes mid-run | Temporal resumes from last checkpoint |

## Configuration

### Environment Variables
```bash
# API Keys
TIINGO_API_KEY=your_key_here

# Ollama
OLLAMA_HOST=http://localhost:11434
OLLAMA_MODEL=mistral

# SQLite
DATABASE_PATH=./data/alpha.db

# Temporal
TEMPORAL_ADDRESS=localhost:7233
TEMPORAL_NAMESPACE=default
TEMPORAL_TASK_QUEUE=alpha-pipeline

# Tuning
SCRAPE_STAGGER_MS=36000
MAX_VIDEOS_PER_CHANNEL=50
ACCURACY_CHECK_DAYS=14
ACCURACY_THRESHOLD_PCT=2
```

## Testing Strategy

### Activity Tests
- Mock external dependencies (yt-dlp, Ollama, Tiingo)
- Test happy paths and edge cases
- Use fixtures for transcripts, LLM responses, price data

### Workflow Tests
- Use Temporal's `TestWorkflowEnvironment`
- Mock activities to control behavior
- Test workflow logic, child workflow spawning, error handling

### Key Test Scenarios
| Component | Happy Path | Edge Cases |
|-----------|-----------|------------|
| Scraper | New videos found | No new videos, rate limited, channel deleted |
| Extractor | Clean JSON, multiple tickers | Malformed JSON, no tickers, retry success |
| Price Tracker | Prices fetched | Ticker delisted, API timeout, weekend gaps |
| Accuracy Scorer | Correct/incorrect scoring | Missing prices, video has no mentions |
| Feature Builder | Rolling windows calculated | Not enough history, channel with no videos |
| Backfill | Year of data loaded | Partial failures, resume from checkpoint |
