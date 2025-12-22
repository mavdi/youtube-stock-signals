# Phase 1: Project Setup & Infrastructure

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Set up the TypeScript project with Temporal, SQLite, and all dependencies configured.

**Architecture:** Initialize npm project, install Temporal SDK and dependencies, create database schema, set up basic Temporal worker infrastructure.

**Tech Stack:** Node 22, TypeScript, Temporal, better-sqlite3, Vitest

---

## Task 1: Initialize npm Project

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`

**Step 1: Initialize package.json**

Run:
```bash
npm init -y
```

**Step 2: Update package.json with project config**

Edit `package.json`:
```json
{
  "name": "alpha",
  "version": "0.0.1",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "start": "node dist/worker.js",
    "start:client": "node dist/client.js",
    "test": "vitest",
    "test:run": "vitest run",
    "lint": "eslint src --ext .ts"
  },
  "engines": {
    "node": ">=22"
  }
}
```

**Step 3: Create tsconfig.json**

Create `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "resolveJsonModule": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**Step 4: Commit**

```bash
git add package.json tsconfig.json
git commit -m "chore: initialize npm project with TypeScript config"
```

---

## Task 2: Install Dependencies

**Files:**
- Modify: `package.json`

**Step 1: Install Temporal SDK**

Run:
```bash
npm install @temporalio/client @temporalio/worker @temporalio/workflow @temporalio/activity
```

**Step 2: Install runtime dependencies**

Run:
```bash
npm install better-sqlite3 zod dotenv
```

**Step 3: Install dev dependencies**

Run:
```bash
npm install -D typescript @types/node @types/better-sqlite3 vitest @temporalio/testing eslint @typescript-eslint/parser @typescript-eslint/eslint-plugin eslint-config-prettier eslint-plugin-deprecation
```

**Step 4: Verify installation**

Run:
```bash
npm ls @temporalio/client better-sqlite3 vitest
```

Expected: Shows installed versions without errors

**Step 5: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: install Temporal, SQLite, and dev dependencies"
```

---

## Task 3: Create Directory Structure

**Files:**
- Create: `src/activities/`
- Create: `src/workflows/`
- Create: `src/lib/`
- Create: `src/config/`
- Create: `src/__tests__/`
- Create: `data/`

**Step 1: Create directories**

Run:
```bash
mkdir -p src/activities src/workflows src/lib src/config src/__tests__/activities src/__tests__/workflows src/__tests__/fixtures data
```

**Step 2: Create .gitkeep for data directory**

Run:
```bash
touch data/.gitkeep
```

**Step 3: Update .gitignore**

Append to `.gitignore`:
```
node_modules
dist
*.db
.env
.env.local
```

**Step 4: Commit**

```bash
git add .gitignore data/.gitkeep
git commit -m "chore: create project directory structure"
```

---

## Task 4: Create Environment Configuration

**Files:**
- Create: `src/config/env.ts`
- Create: `.env.example`
- Create: `src/__tests__/config/env.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/config/env.test.ts`:
```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('env config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('loads required environment variables', async () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.DATABASE_PATH = './test.db';

    const { getConfig } = await import('../../config/env.js');
    const config = getConfig();

    expect(config.tiingoApiKey).toBe('test-key');
    expect(config.databasePath).toBe('./test.db');
  });

  it('uses defaults for optional variables', async () => {
    process.env.TIINGO_API_KEY = 'test-key';

    const { getConfig } = await import('../../config/env.js');
    const config = getConfig();

    expect(config.ollamaHost).toBe('http://localhost:11434');
    expect(config.ollamaModel).toBe('mistral');
    expect(config.accuracyCheckDays).toBe(14);
    expect(config.accuracyThresholdPct).toBe(2);
  });

  it('throws if TIINGO_API_KEY is missing', async () => {
    delete process.env.TIINGO_API_KEY;

    const { getConfig } = await import('../../config/env.js');
    expect(() => getConfig()).toThrow('TIINGO_API_KEY');
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/config/env.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/config/env.ts`:
```typescript
import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  // Required
  TIINGO_API_KEY: z.string().min(1, 'TIINGO_API_KEY is required'),

  // Optional with defaults
  DATABASE_PATH: z.string().default('./data/alpha.db'),
  OLLAMA_HOST: z.string().default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().default('mistral'),
  TEMPORAL_ADDRESS: z.string().default('localhost:7233'),
  TEMPORAL_NAMESPACE: z.string().default('default'),
  TEMPORAL_TASK_QUEUE: z.string().default('alpha-pipeline'),
  SCRAPE_STAGGER_MS: z.coerce.number().default(36000),
  MAX_VIDEOS_PER_CHANNEL: z.coerce.number().default(50),
  ACCURACY_CHECK_DAYS: z.coerce.number().default(14),
  ACCURACY_THRESHOLD_PCT: z.coerce.number().default(2),
});

export interface Config {
  tiingoApiKey: string;
  databasePath: string;
  ollamaHost: string;
  ollamaModel: string;
  temporalAddress: string;
  temporalNamespace: string;
  temporalTaskQueue: string;
  scrapeStaggerMs: number;
  maxVideosPerChannel: number;
  accuracyCheckDays: number;
  accuracyThresholdPct: number;
}

let cachedConfig: Config | null = null;

export function getConfig(): Config {
  if (cachedConfig) return cachedConfig;

  const parsed = envSchema.parse(process.env);

  cachedConfig = {
    tiingoApiKey: parsed.TIINGO_API_KEY,
    databasePath: parsed.DATABASE_PATH,
    ollamaHost: parsed.OLLAMA_HOST,
    ollamaModel: parsed.OLLAMA_MODEL,
    temporalAddress: parsed.TEMPORAL_ADDRESS,
    temporalNamespace: parsed.TEMPORAL_NAMESPACE,
    temporalTaskQueue: parsed.TEMPORAL_TASK_QUEUE,
    scrapeStaggerMs: parsed.SCRAPE_STAGGER_MS,
    maxVideosPerChannel: parsed.MAX_VIDEOS_PER_CHANNEL,
    accuracyCheckDays: parsed.ACCURACY_CHECK_DAYS,
    accuracyThresholdPct: parsed.ACCURACY_THRESHOLD_PCT,
  };

  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
```

**Step 4: Update test to reset cache**

Update `src/__tests__/config/env.test.ts` - add import and reset:
```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resetConfigCache } from '../../config/env.js';

describe('env config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    resetConfigCache();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    resetConfigCache();
  });

  it('loads required environment variables', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.DATABASE_PATH = './test.db';

    const { getConfig } = require('../../config/env.js');
    resetConfigCache();
    const config = getConfig();

    expect(config.tiingoApiKey).toBe('test-key');
    expect(config.databasePath).toBe('./test.db');
  });

  it('uses defaults for optional variables', () => {
    process.env.TIINGO_API_KEY = 'test-key';

    const { getConfig } = require('../../config/env.js');
    resetConfigCache();
    const config = getConfig();

    expect(config.ollamaHost).toBe('http://localhost:11434');
    expect(config.ollamaModel).toBe('mistral');
    expect(config.accuracyCheckDays).toBe(14);
    expect(config.accuracyThresholdPct).toBe(2);
  });

  it('throws if TIINGO_API_KEY is missing', () => {
    delete process.env.TIINGO_API_KEY;

    const { getConfig, resetConfigCache: reset } = require('../../config/env.js');
    reset();
    expect(() => getConfig()).toThrow();
  });
});
```

**Step 5: Create vitest config**

Create `vitest.config.ts`:
```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
```

**Step 6: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/config/env.test.ts
```

Expected: PASS

**Step 7: Create .env.example**

Create `.env.example`:
```bash
# Required
TIINGO_API_KEY=your_tiingo_api_key_here

# Optional - defaults shown
DATABASE_PATH=./data/alpha.db
OLLAMA_HOST=http://localhost:11434
OLLAMA_MODEL=mistral
TEMPORAL_ADDRESS=localhost:7233
TEMPORAL_NAMESPACE=default
TEMPORAL_TASK_QUEUE=alpha-pipeline
SCRAPE_STAGGER_MS=36000
MAX_VIDEOS_PER_CHANNEL=50
ACCURACY_CHECK_DAYS=14
ACCURACY_THRESHOLD_PCT=2
```

**Step 8: Commit**

```bash
git add src/config/env.ts src/__tests__/config/env.test.ts .env.example vitest.config.ts
git commit -m "feat: add environment configuration with validation"
```

---

## Task 5: Create Database Schema Types

**Files:**
- Create: `src/lib/schema.ts`
- Create: `src/__tests__/lib/schema.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/schema.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import {
  channelSchema,
  videoSchema,
  mentionSchema,
  priceSchema,
  outcomeSchema,
  channelFeaturesSchema,
  type Channel,
  type Video,
  type Mention,
} from '../../lib/schema.js';

describe('schema validation', () => {
  it('validates a valid channel', () => {
    const channel: Channel = {
      id: 'UC123',
      name: 'Test Channel',
      addedAt: new Date().toISOString(),
    };
    expect(() => channelSchema.parse(channel)).not.toThrow();
  });

  it('validates a valid video', () => {
    const video: Video = {
      id: 'abc123',
      channelId: 'UC123',
      title: 'Test Video',
      publishedAt: new Date().toISOString(),
      transcript: 'Some transcript text',
      processedAt: new Date().toISOString(),
    };
    expect(() => videoSchema.parse(video)).not.toThrow();
  });

  it('validates a valid mention', () => {
    const mention: Mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 0.85,
      reasoning: 'Speaker recommends buying',
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).not.toThrow();
  });

  it('rejects invalid sentiment', () => {
    const mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'neutral', // invalid
      confidence: 0.85,
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });

  it('rejects confidence out of range', () => {
    const mention = {
      id: 1,
      videoId: 'abc123',
      ticker: 'AAPL',
      sentiment: 'bullish',
      confidence: 1.5, // invalid - must be 0-1
      extractedAt: new Date().toISOString(),
    };
    expect(() => mentionSchema.parse(mention)).toThrow();
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/lib/schema.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/lib/schema.ts`:
```typescript
import { z } from 'zod';

// Channel schema
export const channelSchema = z.object({
  id: z.string(),
  name: z.string(),
  addedAt: z.string().datetime(),
});
export type Channel = z.infer<typeof channelSchema>;

// Video schema
export const videoSchema = z.object({
  id: z.string(),
  channelId: z.string(),
  title: z.string(),
  publishedAt: z.string().datetime(),
  transcript: z.string().nullable(),
  processedAt: z.string().datetime().nullable(),
});
export type Video = z.infer<typeof videoSchema>;

// Mention schema
export const mentionSchema = z.object({
  id: z.number().optional(), // auto-increment, optional on insert
  videoId: z.string(),
  ticker: z.string().toUpperCase(),
  sentiment: z.enum(['bullish', 'bearish']),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().nullable().optional(),
  extractedAt: z.string().datetime(),
});
export type Mention = z.infer<typeof mentionSchema>;

// Price schema
export const priceSchema = z.object({
  ticker: z.string().toUpperCase(),
  date: z.string(), // YYYY-MM-DD
  close: z.number(),
});
export type Price = z.infer<typeof priceSchema>;

// Outcome schema
export const outcomeSchema = z.object({
  mentionId: z.number(),
  priceAtVideo: z.number(),
  priceAtCheck: z.number(),
  pctChange: z.number(),
  correct: z.boolean(),
  scoredAt: z.string().datetime(),
});
export type Outcome = z.infer<typeof outcomeSchema>;

// Channel features schema
export const channelFeaturesSchema = z.object({
  channelId: z.string(),
  date: z.string(), // YYYY-MM-DD
  accuracy7d: z.number().nullable(),
  accuracy30d: z.number().nullable(),
  accuracy90d: z.number().nullable(),
  accuracy180d: z.number().nullable(),
  videos7d: z.number(),
  videos30d: z.number(),
  mentionsPerVideo7d: z.number().nullable(),
  mentionsPerVideo30d: z.number().nullable(),
  avgConfidence7d: z.number().nullable(),
  confidenceAccuracyCorr30d: z.number().nullable(),
  accuracyStddev30d: z.number().nullable(),
  sentimentRatio7d: z.number().nullable(),
  uniqueTickers7d: z.number(),
  uniqueTickers30d: z.number(),
});
export type ChannelFeatures = z.infer<typeof channelFeaturesSchema>;

// LLM extraction output schema
export const extractionResultSchema = z.array(
  z.object({
    ticker: z.string().toUpperCase(),
    sentiment: z.enum(['bullish', 'bearish']),
    confidence: z.number().min(0).max(1),
    reasoning: z.string().optional(),
  })
);
export type ExtractionResult = z.infer<typeof extractionResultSchema>;
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/lib/schema.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/schema.ts src/__tests__/lib/schema.test.ts
git commit -m "feat: add Zod schemas for all database entities"
```

---

## Task 6: Create Database Setup and Migrations

**Files:**
- Create: `src/lib/db.ts`
- Create: `src/__tests__/lib/db.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/lib/db.test.ts`:
```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import { createDatabase, closeDatabase } from '../../lib/db.js';
import type Database from 'better-sqlite3';

const TEST_DB_PATH = './data/test.db';

describe('database setup', () => {
  let db: Database.Database;

  beforeEach(() => {
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  afterEach(() => {
    if (db) {
      closeDatabase(db);
    }
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  it('creates database with all tables', () => {
    db = createDatabase(TEST_DB_PATH);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as { name: string }[];

    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toContain('channels');
    expect(tableNames).toContain('videos');
    expect(tableNames).toContain('mentions');
    expect(tableNames).toContain('prices');
    expect(tableNames).toContain('outcomes');
    expect(tableNames).toContain('channel_features');
  });

  it('creates videos table with correct columns', () => {
    db = createDatabase(TEST_DB_PATH);

    const columns = db.prepare("PRAGMA table_info('videos')").all() as {
      name: string;
      type: string;
    }[];

    const columnNames = columns.map((c) => c.name);
    expect(columnNames).toContain('id');
    expect(columnNames).toContain('channel_id');
    expect(columnNames).toContain('title');
    expect(columnNames).toContain('published_at');
    expect(columnNames).toContain('transcript');
    expect(columnNames).toContain('processed_at');
  });

  it('creates mentions table with foreign key', () => {
    db = createDatabase(TEST_DB_PATH);

    const fks = db.prepare("PRAGMA foreign_key_list('mentions')").all() as {
      table: string;
    }[];

    expect(fks.some((fk) => fk.table === 'videos')).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/lib/db.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/lib/db.ts`:
```typescript
import Database from 'better-sqlite3';

const SCHEMA = `
  -- Channels we're tracking
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    added_at TEXT NOT NULL
  );

  -- Individual videos
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    title TEXT NOT NULL,
    published_at TEXT NOT NULL,
    transcript TEXT,
    processed_at TEXT,
    FOREIGN KEY (channel_id) REFERENCES channels(id)
  );

  -- Extracted mentions (one video can mention multiple tickers)
  CREATE TABLE IF NOT EXISTS mentions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    sentiment TEXT NOT NULL CHECK (sentiment IN ('bullish', 'bearish')),
    confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    reasoning TEXT,
    extracted_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id)
  );

  -- Daily price data for tickers we care about
  CREATE TABLE IF NOT EXISTS prices (
    ticker TEXT NOT NULL,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    PRIMARY KEY (ticker, date)
  );

  -- Accuracy outcomes (populated 14 days after video)
  CREATE TABLE IF NOT EXISTS outcomes (
    mention_id INTEGER PRIMARY KEY,
    price_at_video REAL NOT NULL,
    price_at_check REAL NOT NULL,
    pct_change REAL NOT NULL,
    correct INTEGER NOT NULL,
    scored_at TEXT NOT NULL,
    FOREIGN KEY (mention_id) REFERENCES mentions(id)
  );

  -- Daily computed features per channel
  CREATE TABLE IF NOT EXISTS channel_features (
    channel_id TEXT NOT NULL,
    date TEXT NOT NULL,
    accuracy_7d REAL,
    accuracy_30d REAL,
    accuracy_90d REAL,
    accuracy_180d REAL,
    videos_7d INTEGER NOT NULL,
    videos_30d INTEGER NOT NULL,
    mentions_per_video_7d REAL,
    mentions_per_video_30d REAL,
    avg_confidence_7d REAL,
    confidence_accuracy_corr_30d REAL,
    accuracy_stddev_30d REAL,
    sentiment_ratio_7d REAL,
    unique_tickers_7d INTEGER NOT NULL,
    unique_tickers_30d INTEGER NOT NULL,
    PRIMARY KEY (channel_id, date),
    FOREIGN KEY (channel_id) REFERENCES channels(id)
  );

  -- Indexes for common queries
  CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id);
  CREATE INDEX IF NOT EXISTS idx_videos_published ON videos(published_at);
  CREATE INDEX IF NOT EXISTS idx_mentions_video ON mentions(video_id);
  CREATE INDEX IF NOT EXISTS idx_mentions_ticker ON mentions(ticker);
  CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date);
  CREATE INDEX IF NOT EXISTS idx_channel_features_date ON channel_features(date);
`;

export function createDatabase(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

export function closeDatabase(db: Database.Database): void {
  db.close();
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/lib/db.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/lib/db.ts src/__tests__/lib/db.test.ts
git commit -m "feat: add SQLite database setup with schema"
```

---

## Task 7: Create Channel Configuration Loader

**Files:**
- Create: `src/config/channels.ts`
- Create: `src/config/channels.json`
- Create: `src/__tests__/config/channels.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/config/channels.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import { loadChannels, type ChannelConfig } from '../../config/channels.js';
import { writeFileSync, unlinkSync } from 'fs';

const TEST_CONFIG_PATH = './src/__tests__/fixtures/test-channels.json';

describe('channel config loader', () => {
  it('loads channels from JSON file', () => {
    const testChannels: ChannelConfig[] = [
      { id: 'UC123', name: 'Channel One' },
      { id: 'UC456', name: 'Channel Two' },
    ];
    writeFileSync(TEST_CONFIG_PATH, JSON.stringify({ channels: testChannels }));

    const channels = loadChannels(TEST_CONFIG_PATH);

    expect(channels).toHaveLength(2);
    expect(channels[0].id).toBe('UC123');
    expect(channels[1].name).toBe('Channel Two');

    unlinkSync(TEST_CONFIG_PATH);
  });

  it('throws on invalid config structure', () => {
    writeFileSync(TEST_CONFIG_PATH, JSON.stringify({ invalid: true }));

    expect(() => loadChannels(TEST_CONFIG_PATH)).toThrow();

    unlinkSync(TEST_CONFIG_PATH);
  });

  it('throws on missing file', () => {
    expect(() => loadChannels('./nonexistent.json')).toThrow();
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/config/channels.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/config/channels.ts`:
```typescript
import { readFileSync } from 'fs';
import { z } from 'zod';

const channelConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
});

const channelsFileSchema = z.object({
  channels: z.array(channelConfigSchema),
});

export type ChannelConfig = z.infer<typeof channelConfigSchema>;

export function loadChannels(path: string): ChannelConfig[] {
  const content = readFileSync(path, 'utf-8');
  const parsed = JSON.parse(content);
  const validated = channelsFileSchema.parse(parsed);
  return validated.channels;
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/config/channels.test.ts
```

Expected: PASS

**Step 5: Create initial channels.json**

Create `src/config/channels.json`:
```json
{
  "channels": []
}
```

**Step 6: Commit**

```bash
git add src/config/channels.ts src/config/channels.json src/__tests__/config/channels.test.ts
git commit -m "feat: add channel configuration loader"
```

---

## Task 8: Create Basic Temporal Worker Setup

**Files:**
- Create: `src/worker.ts`
- Create: `src/activities/index.ts`
- Create: `src/workflows/index.ts`

**Step 1: Create placeholder activities barrel**

Create `src/activities/index.ts`:
```typescript
// Activity implementations will be added in subsequent phases
export {};
```

**Step 2: Create placeholder workflows barrel**

Create `src/workflows/index.ts`:
```typescript
// Workflow implementations will be added in subsequent phases
export {};
```

**Step 3: Create worker entry point**

Create `src/worker.ts`:
```typescript
import { Worker, NativeConnection } from '@temporalio/worker';
import { getConfig } from './config/env.js';
import { createDatabase } from './lib/db.js';

async function run() {
  const config = getConfig();

  // Initialize database
  const db = createDatabase(config.databasePath);
  console.log(`Database initialized at ${config.databasePath}`);

  // Create Temporal connection
  const connection = await NativeConnection.connect({
    address: config.temporalAddress,
  });

  // Create worker
  const worker = await Worker.create({
    connection,
    namespace: config.temporalNamespace,
    taskQueue: config.temporalTaskQueue,
    workflowsPath: new URL('./workflows/index.js', import.meta.url).pathname,
    activities: {}, // Will be populated in subsequent phases
  });

  console.log(`Worker started, listening on task queue: ${config.temporalTaskQueue}`);

  // Handle shutdown
  process.on('SIGINT', async () => {
    console.log('Shutting down worker...');
    await worker.shutdown();
    db.close();
    process.exit(0);
  });

  await worker.run();
}

run().catch((err) => {
  console.error('Worker failed:', err);
  process.exit(1);
});
```

**Step 4: Verify TypeScript compiles**

Run:
```bash
npx tsc --noEmit
```

Expected: No errors (or only minor ones we'll fix)

**Step 5: Commit**

```bash
git add src/worker.ts src/activities/index.ts src/workflows/index.ts
git commit -m "feat: add basic Temporal worker setup"
```

---

## Phase 1 Complete

**Summary of what was built:**
- npm project with TypeScript configuration
- All dependencies installed (Temporal, SQLite, Vitest, etc.)
- Directory structure for activities, workflows, tests
- Environment configuration with Zod validation
- Zod schemas for all database entities
- SQLite database setup with full schema
- Channel configuration loader
- Basic Temporal worker skeleton

**Next phase:** Phase 2 - YouTube Scraping (yt-dlp activities and scrape workflows)
