# Phase 2: YouTube Scraping

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement yt-dlp activities and Temporal workflows for scraping YouTube channel videos and transcripts.

**Architecture:** Create activities that wrap yt-dlp CLI for fetching video lists and transcripts, then build workflows that orchestrate hourly channel scraping with staggered execution.

**Tech Stack:** yt-dlp (CLI), Temporal activities/workflows, better-sqlite3

**Prerequisites:** Phase 1 complete (project setup, database schema)

---

## Task 1: Install yt-dlp

**Files:**
- None (system dependency)

**Step 1: Verify yt-dlp is installed**

Run:
```bash
which yt-dlp || echo "yt-dlp not found"
```

If not found, install:
```bash
brew install yt-dlp  # macOS
# or: pip install yt-dlp
```

**Step 2: Verify it works**

Run:
```bash
yt-dlp --version
```

Expected: Version number (e.g., `2024.12.13`)

---

## Task 2: Create YouTube Types

**Files:**
- Create: `src/lib/youtube-types.ts`

**Step 1: Create types file**

Create `src/lib/youtube-types.ts`:
```typescript
export interface YouTubeVideo {
  id: string;
  title: string;
  channelId: string;
  publishedAt: string; // ISO 8601
  duration: number; // seconds
}

export interface YouTubeTranscript {
  videoId: string;
  text: string;
  language: string;
}

export interface ChannelScrapeResult {
  channelId: string;
  videos: YouTubeVideo[];
  newVideosCount: number;
}

export interface VideoProcessResult {
  videoId: string;
  success: boolean;
  error?: string;
  hasTranscript: boolean;
}
```

**Step 2: Commit**

```bash
git add src/lib/youtube-types.ts
git commit -m "feat: add YouTube-related types"
```

---

## Task 3: Create yt-dlp Wrapper Activity - List Videos

**Files:**
- Create: `src/activities/youtube.ts`
- Create: `src/__tests__/activities/youtube.test.ts`
- Create: `src/__tests__/fixtures/yt-dlp-output.json`

**Step 1: Create test fixture**

Create `src/__tests__/fixtures/yt-dlp-output.json`:
```json
[
  {
    "id": "abc123",
    "title": "Stock Market Update - NVDA Analysis",
    "channel_id": "UC123",
    "upload_date": "20241215",
    "duration": 1234
  },
  {
    "id": "def456",
    "title": "Why AAPL is a Buy",
    "channel_id": "UC123",
    "upload_date": "20241214",
    "duration": 567
  }
]
```

**Step 2: Write the failing test**

Create `src/__tests__/activities/youtube.test.ts`:
```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { listChannelVideos, getVideoTranscript } from '../../activities/youtube.js';
import { exec } from 'child_process';
import { promisify } from 'util';

// Mock child_process
vi.mock('child_process', () => ({
  exec: vi.fn(),
}));

const mockExec = vi.mocked(exec);

describe('youtube activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listChannelVideos', () => {
    it('parses yt-dlp output into video objects', async () => {
      const ytDlpOutput = JSON.stringify([
        {
          id: 'abc123',
          title: 'Stock Market Update',
          channel_id: 'UC123',
          upload_date: '20241215',
          duration: 1234,
        },
      ]);

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideos('UC123', 10);

      expect(videos).toHaveLength(1);
      expect(videos[0].id).toBe('abc123');
      expect(videos[0].title).toBe('Stock Market Update');
      expect(videos[0].publishedAt).toBe('2024-12-15T00:00:00.000Z');
    });

    it('limits results to maxVideos', async () => {
      const ytDlpOutput = JSON.stringify([
        { id: '1', title: 'V1', channel_id: 'UC123', upload_date: '20241215', duration: 100 },
        { id: '2', title: 'V2', channel_id: 'UC123', upload_date: '20241214', duration: 100 },
        { id: '3', title: 'V3', channel_id: 'UC123', upload_date: '20241213', duration: 100 },
      ]);

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideos('UC123', 2);

      expect(videos).toHaveLength(2);
    });

    it('throws on yt-dlp error', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(new Error('yt-dlp failed'), { stdout: '', stderr: 'error' });
        return {} as any;
      });

      await expect(listChannelVideos('UC123', 10)).rejects.toThrow('yt-dlp failed');
    });
  });

  describe('getVideoTranscript', () => {
    it('returns transcript text from yt-dlp', async () => {
      const transcriptOutput = 'This is the transcript text for the video.';

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: transcriptOutput, stderr: '' });
        return {} as any;
      });

      const result = await getVideoTranscript('abc123');

      expect(result.videoId).toBe('abc123');
      expect(result.text).toBe(transcriptOutput);
    });

    it('returns null text when no transcript available', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(
          new Error('No subtitles'),
          { stdout: '', stderr: 'ERROR: No subtitles' }
        );
        return {} as any;
      });

      const result = await getVideoTranscript('abc123');

      expect(result.videoId).toBe('abc123');
      expect(result.text).toBeNull();
    });
  });
});
```

**Step 3: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/youtube.test.ts
```

Expected: FAIL - Cannot find module

**Step 4: Write implementation**

Create `src/activities/youtube.ts`:
```typescript
import { exec } from 'child_process';
import { promisify } from 'util';
import type { YouTubeVideo, YouTubeTranscript } from '../lib/youtube-types.js';

const execAsync = promisify(exec);

interface YtDlpVideoInfo {
  id: string;
  title: string;
  channel_id: string;
  upload_date: string; // YYYYMMDD
  duration: number;
}

function parseUploadDate(yyyymmdd: string): string {
  const year = yyyymmdd.slice(0, 4);
  const month = yyyymmdd.slice(4, 6);
  const day = yyyymmdd.slice(6, 8);
  return new Date(`${year}-${month}-${day}T00:00:00.000Z`).toISOString();
}

export async function listChannelVideos(
  channelId: string,
  maxVideos: number
): Promise<YouTubeVideo[]> {
  const cmd = [
    'yt-dlp',
    '--flat-playlist',
    '--dump-json',
    '--no-warnings',
    '--playlist-end', String(maxVideos),
    `https://www.youtube.com/channel/${channelId}/videos`,
  ].join(' ');

  const { stdout } = await execAsync(cmd, { maxBuffer: 10 * 1024 * 1024 });

  // yt-dlp outputs one JSON object per line
  const lines = stdout.trim().split('\n').filter(Boolean);
  const videos: YouTubeVideo[] = [];

  for (const line of lines) {
    const info: YtDlpVideoInfo = JSON.parse(line);
    videos.push({
      id: info.id,
      title: info.title,
      channelId: info.channel_id,
      publishedAt: parseUploadDate(info.upload_date),
      duration: info.duration,
    });

    if (videos.length >= maxVideos) break;
  }

  return videos;
}

export async function getVideoTranscript(videoId: string): Promise<YouTubeTranscript> {
  const cmd = [
    'yt-dlp',
    '--write-auto-sub',
    '--sub-lang', 'en',
    '--skip-download',
    '--sub-format', 'vtt',
    '-o', '-',
    '--print', '%(subtitles.en.-1.data)s',
    `https://www.youtube.com/watch?v=${videoId}`,
  ].join(' ');

  try {
    const { stdout } = await execAsync(cmd, { maxBuffer: 10 * 1024 * 1024 });

    // Clean up VTT format - remove timestamps and formatting
    const cleanedText = cleanVttTranscript(stdout);

    return {
      videoId,
      text: cleanedText || null,
      language: 'en',
    };
  } catch (error) {
    // No transcript available
    return {
      videoId,
      text: null,
      language: 'en',
    };
  }
}

function cleanVttTranscript(vtt: string): string {
  if (!vtt || vtt === 'NA') return '';

  // Remove VTT header and timestamps
  const lines = vtt.split('\n');
  const textLines: string[] = [];

  for (const line of lines) {
    // Skip timestamps (00:00:00.000 --> 00:00:00.000)
    if (line.includes('-->')) continue;
    // Skip WEBVTT header
    if (line.startsWith('WEBVTT')) continue;
    // Skip empty lines and style tags
    if (!line.trim() || line.startsWith('Kind:') || line.startsWith('Language:')) continue;
    // Skip numeric cue identifiers
    if (/^\d+$/.test(line.trim())) continue;

    // Remove HTML-like tags
    const cleaned = line.replace(/<[^>]+>/g, '').trim();
    if (cleaned) {
      textLines.push(cleaned);
    }
  }

  // Deduplicate consecutive identical lines (common in auto-captions)
  const deduped: string[] = [];
  for (const line of textLines) {
    if (deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
  }

  return deduped.join(' ');
}
```

**Step 5: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/activities/youtube.test.ts
```

Expected: PASS

**Step 6: Commit**

```bash
git add src/activities/youtube.ts src/__tests__/activities/youtube.test.ts src/__tests__/fixtures/yt-dlp-output.json
git commit -m "feat: add YouTube activities for listing videos and fetching transcripts"
```

---

## Task 4: Create Database Activities for Videos

**Files:**
- Create: `src/activities/db.ts`
- Create: `src/__tests__/activities/db.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/activities/db.test.ts`:
```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'fs';
import Database from 'better-sqlite3';
import { createDatabase } from '../../lib/db.js';
import {
  createDbActivities,
  type DbActivities,
} from '../../activities/db.js';

const TEST_DB_PATH = './data/test-activities.db';

describe('database activities', () => {
  let db: Database.Database;
  let activities: DbActivities;

  beforeEach(() => {
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
    db = createDatabase(TEST_DB_PATH);
    activities = createDbActivities(db);
  });

  afterEach(() => {
    db.close();
    if (existsSync(TEST_DB_PATH)) {
      unlinkSync(TEST_DB_PATH);
    }
  });

  describe('channels', () => {
    it('upserts and retrieves a channel', async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });

      const channel = await activities.getChannel('UC123');
      expect(channel).not.toBeNull();
      expect(channel?.name).toBe('Test Channel');
    });
  });

  describe('videos', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
    });

    it('saves and retrieves a video', async () => {
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: 'This is a test transcript',
        processedAt: new Date().toISOString(),
      });

      const video = await activities.getVideo('vid123');
      expect(video).not.toBeNull();
      expect(video?.title).toBe('Test Video');
      expect(video?.transcript).toBe('This is a test transcript');
    });

    it('returns null for nonexistent video', async () => {
      const video = await activities.getVideo('nonexistent');
      expect(video).toBeNull();
    });

    it('gets latest video date for channel', async () => {
      await activities.saveVideo({
        id: 'vid1',
        channelId: 'UC123',
        title: 'Old Video',
        publishedAt: '2024-01-01T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      });
      await activities.saveVideo({
        id: 'vid2',
        channelId: 'UC123',
        title: 'New Video',
        publishedAt: '2024-12-15T00:00:00.000Z',
        transcript: null,
        processedAt: null,
      });

      const latest = await activities.getLatestVideoDate('UC123');
      expect(latest).toBe('2024-12-15T00:00:00.000Z');
    });

    it('returns null when channel has no videos', async () => {
      const latest = await activities.getLatestVideoDate('UC123');
      expect(latest).toBeNull();
    });
  });

  describe('mentions', () => {
    beforeEach(async () => {
      await activities.upsertChannel({
        id: 'UC123',
        name: 'Test Channel',
        addedAt: new Date().toISOString(),
      });
      await activities.saveVideo({
        id: 'vid123',
        channelId: 'UC123',
        title: 'Test Video',
        publishedAt: new Date().toISOString(),
        transcript: 'Some transcript',
        processedAt: new Date().toISOString(),
      });
    });

    it('saves and retrieves mentions', async () => {
      await activities.saveMentions([
        {
          videoId: 'vid123',
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.85,
          reasoning: 'Strong buy signal',
          extractedAt: new Date().toISOString(),
        },
        {
          videoId: 'vid123',
          ticker: 'NVDA',
          sentiment: 'bearish',
          confidence: 0.6,
          reasoning: null,
          extractedAt: new Date().toISOString(),
        },
      ]);

      const mentions = await activities.getMentionsForVideo('vid123');
      expect(mentions).toHaveLength(2);
      expect(mentions[0].ticker).toBe('AAPL');
      expect(mentions[1].ticker).toBe('NVDA');
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/activities/db.ts`:
```typescript
import type Database from 'better-sqlite3';
import type { Channel, Video, Mention, Price, Outcome } from '../lib/schema.js';

export interface DbActivities {
  // Channels
  upsertChannel(channel: Channel): Promise<void>;
  getChannel(id: string): Promise<Channel | null>;
  getAllChannels(): Promise<Channel[]>;

  // Videos
  saveVideo(video: Video): Promise<void>;
  getVideo(id: string): Promise<Video | null>;
  getLatestVideoDate(channelId: string): Promise<string | null>;
  getUnprocessedVideos(limit?: number): Promise<Video[]>;
  markVideoProcessed(videoId: string, processedAt: string): Promise<void>;

  // Mentions
  saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<void>;
  getMentionsForVideo(videoId: string): Promise<Mention[]>;
  getUnScoredMentions(olderThanDays: number): Promise<Mention[]>;

  // Prices
  savePrice(price: Price): Promise<void>;
  savePrices(prices: Price[]): Promise<void>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  getPriceRange(ticker: string, startDate: string, endDate: string): Promise<Price[]>;

  // Outcomes
  saveOutcome(outcome: Outcome): Promise<void>;
  getOutcome(mentionId: number): Promise<Outcome | null>;
}

export function createDbActivities(db: Database.Database): DbActivities {
  // Prepare statements
  const stmts = {
    upsertChannel: db.prepare(`
      INSERT INTO channels (id, name, added_at)
      VALUES (@id, @name, @addedAt)
      ON CONFLICT(id) DO UPDATE SET name = @name
    `),
    getChannel: db.prepare('SELECT * FROM channels WHERE id = ?'),
    getAllChannels: db.prepare('SELECT * FROM channels'),

    saveVideo: db.prepare(`
      INSERT INTO videos (id, channel_id, title, published_at, transcript, processed_at)
      VALUES (@id, @channelId, @title, @publishedAt, @transcript, @processedAt)
      ON CONFLICT(id) DO UPDATE SET
        transcript = @transcript,
        processed_at = @processedAt
    `),
    getVideo: db.prepare('SELECT * FROM videos WHERE id = ?'),
    getLatestVideoDate: db.prepare(`
      SELECT published_at FROM videos
      WHERE channel_id = ?
      ORDER BY published_at DESC
      LIMIT 1
    `),
    getUnprocessedVideos: db.prepare(`
      SELECT * FROM videos
      WHERE processed_at IS NULL
      ORDER BY published_at DESC
      LIMIT ?
    `),
    markVideoProcessed: db.prepare(`
      UPDATE videos SET processed_at = ? WHERE id = ?
    `),

    saveMention: db.prepare(`
      INSERT INTO mentions (video_id, ticker, sentiment, confidence, reasoning, extracted_at)
      VALUES (@videoId, @ticker, @sentiment, @confidence, @reasoning, @extractedAt)
    `),
    getMentionsForVideo: db.prepare('SELECT * FROM mentions WHERE video_id = ?'),
    getUnScoredMentions: db.prepare(`
      SELECT m.* FROM mentions m
      JOIN videos v ON m.video_id = v.id
      LEFT JOIN outcomes o ON m.id = o.mention_id
      WHERE o.mention_id IS NULL
        AND v.published_at < datetime('now', '-' || ? || ' days')
    `),

    savePrice: db.prepare(`
      INSERT INTO prices (ticker, date, close)
      VALUES (@ticker, @date, @close)
      ON CONFLICT(ticker, date) DO UPDATE SET close = @close
    `),
    getPrice: db.prepare('SELECT * FROM prices WHERE ticker = ? AND date = ?'),
    getPriceRange: db.prepare(`
      SELECT * FROM prices
      WHERE ticker = ? AND date >= ? AND date <= ?
      ORDER BY date
    `),

    saveOutcome: db.prepare(`
      INSERT INTO outcomes (mention_id, price_at_video, price_at_check, pct_change, correct, scored_at)
      VALUES (@mentionId, @priceAtVideo, @priceAtCheck, @pctChange, @correct, @scoredAt)
    `),
    getOutcome: db.prepare('SELECT * FROM outcomes WHERE mention_id = ?'),
  };

  // Row mappers
  function mapChannel(row: any): Channel | null {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      addedAt: row.added_at,
    };
  }

  function mapVideo(row: any): Video | null {
    if (!row) return null;
    return {
      id: row.id,
      channelId: row.channel_id,
      title: row.title,
      publishedAt: row.published_at,
      transcript: row.transcript,
      processedAt: row.processed_at,
    };
  }

  function mapMention(row: any): Mention {
    return {
      id: row.id,
      videoId: row.video_id,
      ticker: row.ticker,
      sentiment: row.sentiment,
      confidence: row.confidence,
      reasoning: row.reasoning,
      extractedAt: row.extracted_at,
    };
  }

  function mapPrice(row: any): Price | null {
    if (!row) return null;
    return {
      ticker: row.ticker,
      date: row.date,
      close: row.close,
    };
  }

  function mapOutcome(row: any): Outcome | null {
    if (!row) return null;
    return {
      mentionId: row.mention_id,
      priceAtVideo: row.price_at_video,
      priceAtCheck: row.price_at_check,
      pctChange: row.pct_change,
      correct: Boolean(row.correct),
      scoredAt: row.scored_at,
    };
  }

  return {
    // Channels
    async upsertChannel(channel) {
      stmts.upsertChannel.run(channel);
    },
    async getChannel(id) {
      return mapChannel(stmts.getChannel.get(id));
    },
    async getAllChannels() {
      return (stmts.getAllChannels.all() as any[]).map(mapChannel).filter(Boolean) as Channel[];
    },

    // Videos
    async saveVideo(video) {
      stmts.saveVideo.run(video);
    },
    async getVideo(id) {
      return mapVideo(stmts.getVideo.get(id));
    },
    async getLatestVideoDate(channelId) {
      const row = stmts.getLatestVideoDate.get(channelId) as { published_at: string } | undefined;
      return row?.published_at ?? null;
    },
    async getUnprocessedVideos(limit = 100) {
      return (stmts.getUnprocessedVideos.all(limit) as any[]).map(mapVideo).filter(Boolean) as Video[];
    },
    async markVideoProcessed(videoId, processedAt) {
      stmts.markVideoProcessed.run(processedAt, videoId);
    },

    // Mentions
    async saveMentions(mentions) {
      const insert = db.transaction((items: Omit<Mention, 'id'>[]) => {
        for (const mention of items) {
          stmts.saveMention.run(mention);
        }
      });
      insert(mentions);
    },
    async getMentionsForVideo(videoId) {
      return (stmts.getMentionsForVideo.all(videoId) as any[]).map(mapMention);
    },
    async getUnScoredMentions(olderThanDays) {
      return (stmts.getUnScoredMentions.all(olderThanDays) as any[]).map(mapMention);
    },

    // Prices
    async savePrice(price) {
      stmts.savePrice.run(price);
    },
    async savePrices(prices) {
      const insert = db.transaction((items: Price[]) => {
        for (const price of items) {
          stmts.savePrice.run(price);
        }
      });
      insert(prices);
    },
    async getPrice(ticker, date) {
      return mapPrice(stmts.getPrice.get(ticker, date));
    },
    async getPriceRange(ticker, startDate, endDate) {
      return (stmts.getPriceRange.all(ticker, startDate, endDate) as any[])
        .map(mapPrice)
        .filter(Boolean) as Price[];
    },

    // Outcomes
    async saveOutcome(outcome) {
      stmts.saveOutcome.run({
        ...outcome,
        correct: outcome.correct ? 1 : 0,
      });
    },
    async getOutcome(mentionId) {
      return mapOutcome(stmts.getOutcome.get(mentionId));
    },
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/activities/db.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/activities/db.ts src/__tests__/activities/db.test.ts
git commit -m "feat: add database activities for CRUD operations"
```

---

## Task 5: Create Scrape Channel Workflow

**Files:**
- Create: `src/workflows/scrapeChannel.ts`
- Create: `src/__tests__/workflows/scrapeChannel.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/scrapeChannel.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scrapeChannelWorkflow } from '../../workflows/scrapeChannel.js';
import type { YouTubeVideo } from '../../lib/youtube-types.js';

describe('scrapeChannelWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('fetches new videos and saves them', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'vid1',
        title: 'New Video',
        channelId: 'UC123',
        publishedAt: '2024-12-15T00:00:00.000Z',
        duration: 1000,
      },
    ];

    const savedVideos: any[] = [];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => '2024-12-01T00:00:00.000Z',
      saveVideo: async (video: any) => {
        savedVideos.push(video);
      },
      upsertChannel: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/scrapeChannel.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelWorkflow, {
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-1',
      })
    );

    expect(result.newVideosCount).toBe(1);
    expect(savedVideos).toHaveLength(1);
    expect(savedVideos[0].id).toBe('vid1');
  });

  it('skips videos older than last scraped', async () => {
    const mockVideos: YouTubeVideo[] = [
      {
        id: 'old1',
        title: 'Old Video',
        channelId: 'UC123',
        publishedAt: '2024-11-01T00:00:00.000Z', // older than latest
        duration: 1000,
      },
    ];

    const savedVideos: any[] = [];

    const activities = {
      listChannelVideos: async () => mockVideos,
      getLatestVideoDate: async () => '2024-12-01T00:00:00.000Z',
      saveVideo: async (video: any) => {
        savedVideos.push(video);
      },
      upsertChannel: async () => {},
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/scrapeChannel.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelWorkflow, {
        args: [{ channelId: 'UC123', channelName: 'Test Channel', maxVideos: 50 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-2',
      })
    );

    expect(result.newVideosCount).toBe(0);
    expect(savedVideos).toHaveLength(0);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/scrapeChannel.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/scrapeChannel.ts`:
```typescript
import { proxyActivities, log } from '@temporalio/workflow';
import type { YouTubeVideo } from '../lib/youtube-types.js';
import type { Video } from '../lib/schema.js';

// Activity interface for type safety
interface ScrapeActivities {
  listChannelVideos(channelId: string, maxVideos: number): Promise<YouTubeVideo[]>;
  getLatestVideoDate(channelId: string): Promise<string | null>;
  saveVideo(video: Video): Promise<void>;
  upsertChannel(channel: { id: string; name: string; addedAt: string }): Promise<void>;
}

const activities = proxyActivities<ScrapeActivities>({
  startToCloseTimeout: '2m',
  retry: {
    maximumAttempts: 3,
    initialInterval: '30s',
    backoffCoefficient: 2,
  },
});

export interface ScrapeChannelInput {
  channelId: string;
  channelName: string;
  maxVideos: number;
}

export interface ScrapeChannelResult {
  channelId: string;
  videosFound: number;
  newVideosCount: number;
}

export async function scrapeChannelWorkflow(
  input: ScrapeChannelInput
): Promise<ScrapeChannelResult> {
  const { channelId, channelName, maxVideos } = input;

  log.info('Starting channel scrape', { channelId, channelName });

  // Ensure channel exists in DB
  await activities.upsertChannel({
    id: channelId,
    name: channelName,
    addedAt: new Date().toISOString(),
  });

  // Get the latest video we've already scraped
  const latestDate = await activities.getLatestVideoDate(channelId);
  log.info('Latest video date', { channelId, latestDate });

  // Fetch videos from YouTube
  const videos = await activities.listChannelVideos(channelId, maxVideos);
  log.info('Fetched videos from YouTube', { channelId, count: videos.length });

  // Filter to only new videos
  const newVideos = latestDate
    ? videos.filter((v) => new Date(v.publishedAt) > new Date(latestDate))
    : videos;

  log.info('New videos to save', { channelId, count: newVideos.length });

  // Save each new video
  for (const video of newVideos) {
    await activities.saveVideo({
      id: video.id,
      channelId: video.channelId,
      title: video.title,
      publishedAt: video.publishedAt,
      transcript: null, // Will be fetched during extraction
      processedAt: null,
    });
  }

  return {
    channelId,
    videosFound: videos.length,
    newVideosCount: newVideos.length,
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/scrapeChannel.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/workflows/scrapeChannel.ts src/__tests__/workflows/scrapeChannel.test.ts
git commit -m "feat: add scrapeChannel workflow"
```

---

## Task 6: Create Scrape All Channels Workflow

**Files:**
- Create: `src/workflows/scrapeChannels.ts`
- Create: `src/__tests__/workflows/scrapeChannels.test.ts`

**Step 1: Write the failing test**

Create `src/__tests__/workflows/scrapeChannels.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { scrapeChannelsWorkflow } from '../../workflows/scrapeChannels.js';

describe('scrapeChannelsWorkflow', () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await env.teardown();
  });

  it('spawns child workflows for each channel', async () => {
    const childWorkflowsStarted: string[] = [];

    // We can't easily mock child workflows in Temporal testing,
    // so we test the main workflow logic with activities
    const activities = {
      loadChannelConfig: async () => [
        { id: 'UC1', name: 'Channel 1' },
        { id: 'UC2', name: 'Channel 2' },
      ],
    };

    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'test',
      workflowsPath: new URL('../../workflows/scrapeChannels.js', import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(scrapeChannelsWorkflow, {
        args: [{ configPath: './config/channels.json', maxVideosPerChannel: 50, staggerMs: 0 }],
        taskQueue: 'test',
        workflowId: 'test-scrape-all-1',
      })
    );

    expect(result.channelsProcessed).toBe(2);
  });
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
npx vitest run src/__tests__/workflows/scrapeChannels.test.ts
```

Expected: FAIL - Cannot find module

**Step 3: Write implementation**

Create `src/workflows/scrapeChannels.ts`:
```typescript
import {
  proxyActivities,
  executeChild,
  sleep,
  log,
} from '@temporalio/workflow';
import { scrapeChannelWorkflow } from './scrapeChannel.js';
import type { ScrapeChannelResult } from './scrapeChannel.js';

interface ConfigActivities {
  loadChannelConfig(path: string): Promise<{ id: string; name: string }[]>;
}

const activities = proxyActivities<ConfigActivities>({
  startToCloseTimeout: '10s',
});

export interface ScrapeChannelsInput {
  configPath: string;
  maxVideosPerChannel: number;
  staggerMs: number;
}

export interface ScrapeChannelsResult {
  channelsProcessed: number;
  totalNewVideos: number;
  results: ScrapeChannelResult[];
}

export async function scrapeChannelsWorkflow(
  input: ScrapeChannelsInput
): Promise<ScrapeChannelsResult> {
  const { configPath, maxVideosPerChannel, staggerMs } = input;

  log.info('Starting scrapeChannels workflow', { configPath });

  // Load channel configuration
  const channels = await activities.loadChannelConfig(configPath);
  log.info('Loaded channel config', { channelCount: channels.length });

  const results: ScrapeChannelResult[] = [];

  // Process each channel with staggering to avoid rate limits
  for (let i = 0; i < channels.length; i++) {
    const channel = channels[i];

    log.info('Processing channel', {
      index: i + 1,
      total: channels.length,
      channelId: channel.id,
      channelName: channel.name,
    });

    try {
      const result = await executeChild(scrapeChannelWorkflow, {
        args: [{
          channelId: channel.id,
          channelName: channel.name,
          maxVideos: maxVideosPerChannel,
        }],
        workflowId: `scrape-channel-${channel.id}-${Date.now()}`,
      });

      results.push(result);
    } catch (error) {
      log.error('Failed to scrape channel', {
        channelId: channel.id,
        error: String(error),
      });
      // Continue with other channels even if one fails
    }

    // Stagger between channels to avoid rate limiting
    if (staggerMs > 0 && i < channels.length - 1) {
      await sleep(staggerMs);
    }
  }

  const totalNewVideos = results.reduce((sum, r) => sum + r.newVideosCount, 0);

  log.info('Completed scrapeChannels workflow', {
    channelsProcessed: results.length,
    totalNewVideos,
  });

  return {
    channelsProcessed: results.length,
    totalNewVideos,
    results,
  };
}
```

**Step 4: Add loadChannelConfig activity**

Add to `src/activities/youtube.ts`:
```typescript
import { loadChannels, type ChannelConfig } from '../config/channels.js';

export async function loadChannelConfig(path: string): Promise<ChannelConfig[]> {
  return loadChannels(path);
}
```

**Step 5: Run test to verify it passes**

Run:
```bash
npx vitest run src/__tests__/workflows/scrapeChannels.test.ts
```

Expected: PASS

**Step 6: Commit**

```bash
git add src/workflows/scrapeChannels.ts src/__tests__/workflows/scrapeChannels.test.ts src/activities/youtube.ts
git commit -m "feat: add scrapeChannels workflow with child workflow orchestration"
```

---

## Task 7: Update Activity and Workflow Exports

**Files:**
- Modify: `src/activities/index.ts`
- Modify: `src/workflows/index.ts`

**Step 1: Update activities barrel**

Update `src/activities/index.ts`:
```typescript
export { listChannelVideos, getVideoTranscript, loadChannelConfig } from './youtube.js';
export { createDbActivities, type DbActivities } from './db.js';
```

**Step 2: Update workflows barrel**

Update `src/workflows/index.ts`:
```typescript
export { scrapeChannelWorkflow, type ScrapeChannelInput, type ScrapeChannelResult } from './scrapeChannel.js';
export { scrapeChannelsWorkflow, type ScrapeChannelsInput, type ScrapeChannelsResult } from './scrapeChannels.js';
```

**Step 3: Commit**

```bash
git add src/activities/index.ts src/workflows/index.ts
git commit -m "chore: update activity and workflow exports"
```

---

## Phase 2 Complete

**Summary of what was built:**
- YouTube types for videos and transcripts
- yt-dlp wrapper activities for listing videos and fetching transcripts
- Database activities for CRUD operations
- `scrapeChannelWorkflow` - scrapes a single channel for new videos
- `scrapeChannelsWorkflow` - orchestrates scraping all channels with staggering
- Comprehensive tests for all activities and workflows

**Next phase:** Phase 3 - LLM Extraction (Ollama activities and extract workflow)
