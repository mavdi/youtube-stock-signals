# Alpha Workflow Visualization Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Generate interactive workflow graphs for all 17 alpha project workflows using temporalio-graphs, producing explorable HTML visualizations.

**Architecture:** Create a dedicated `scripts/graph/` directory with mock activity definitions and workflow graph builders. Each workflow gets its own graph, plus a system-wide orchestration graph showing parent-child relationships.

**Tech Stack:** temporalio-graphs (already linked), TypeScript, tsx for execution

---

## Phase 1: Setup and Activity Mocking

### Task 1: Create Graph Scripts Directory Structure

**Files:**
- Create: `scripts/graph/activities/` directory
- Create: `scripts/graph/workflows/` directory
- Create: `scripts/graph/output/` directory (gitignored)

**Step 1: Create directories**

```bash
mkdir -p scripts/graph/activities
mkdir -p scripts/graph/workflows
mkdir -p scripts/graph/output
```

**Step 2: Add output to .gitignore**

Add to `.gitignore`:
```
scripts/graph/output/
```

**Step 3: Commit**

```bash
git add -A
git commit -m "chore: add workflow graph scripts directory structure"
```

---

### Task 2: Create Mock Activity Definitions with @Decision Decorators

**Files:**
- Create: `scripts/graph/activities/index.ts`

This file defines all activity interfaces with `@Decision` decorators on decision-point activities.

**Step 1: Create activities/index.ts**

```typescript
// scripts/graph/activities/index.ts

import { Decision } from 'temporalio-graphs';

/**
 * Mock activity class with @Decision decorators for graph building.
 * Covers all activities used across the 17 workflows.
 */
export class MockActivities {
  // ========== YouTube Activities ==========
  async listChannelVideos(channelId: string): Promise<{ videos: unknown[] }> {
    return { videos: [] };
  }

  async listChannelVideosInRange(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<{ videos: unknown[] }> {
    return { videos: [] };
  }

  async getVideoTranscript(videoId: string): Promise<string | null> {
    return null;
  }

  async loadChannelConfig(): Promise<{ channels: unknown[] }> {
    return { channels: [] };
  }

  async fetchChannelMetadata(channelId: string): Promise<unknown> {
    return {};
  }

  async updateChannelMetadata(channelId: string, metadata: unknown): Promise<void> {}

  // ========== Database Activities ==========
  async getVideo(videoId: string): Promise<unknown | null> {
    return null;
  }

  async saveVideo(video: unknown): Promise<void> {}

  async upsertChannel(channel: unknown): Promise<void> {}

  async getLatestVideoDate(channelId: string): Promise<Date | null> {
    return null;
  }

  async getAllChannels(): Promise<unknown[]> {
    return [];
  }

  async saveMentions(mentions: unknown[]): Promise<void> {}

  async getMentionsWithOutcomesForChannel(
    channelId: string,
    windowDays: number
  ): Promise<unknown[]> {
    return [];
  }

  async getVideoCountForChannel(channelId: string, windowDays: number): Promise<number> {
    return 0;
  }

  async saveChannelFeatures(features: unknown): Promise<void> {}

  async getRecentMentionTickers(): Promise<string[]> {
    return [];
  }

  async getDistinctMentionTickers(): Promise<string[]> {
    return [];
  }

  async savePrices(prices: unknown[]): Promise<void> {}

  async getPrice(ticker: string, date: string): Promise<number | null> {
    return null;
  }

  async getClosestPrice(ticker: string, date: string): Promise<number | null> {
    return null;
  }

  async saveOutcome(outcome: unknown): Promise<void> {}

  async saveOutcomesV2(outcomes: unknown[]): Promise<void> {}

  async getMentionsWithPendingValidation(date: string): Promise<unknown[]> {
    return [];
  }

  async getScoredWindowsForMention(mentionId: string): Promise<number[]> {
    return [];
  }

  async getActiveTickers(date: string): Promise<string[]> {
    return [];
  }

  async calculateChannelFeatures(channelId: string, date: string): Promise<unknown> {
    return {};
  }

  async calculateTickerAggregation(ticker: string, date: string): Promise<unknown> {
    return {};
  }

  async saveTickerAggregation(aggregation: unknown): Promise<void> {}

  async getMentionsForFeatureBuild(date: string): Promise<unknown[]> {
    return [];
  }

  async buildPredictionFeatures(mention: unknown): Promise<unknown> {
    return {};
  }

  async savePredictionFeatures(features: unknown): Promise<void> {}

  // ========== Price Activities ==========
  async fetchPriceRange(
    ticker: string,
    startDate: string,
    endDate: string
  ): Promise<unknown[]> {
    return [];
  }

  async fetchDailyPrices(tickers: string[], date: string): Promise<unknown[]> {
    return [];
  }

  async backfillPricesForTicker(ticker: string): Promise<void> {}

  // ========== Ticker Activities ==========
  async fetchTiingoSupportedTickers(): Promise<unknown[]> {
    return [];
  }

  async upsertValidTickers(tickers: unknown[]): Promise<void> {}

  async normalizeTicker(ticker: string): Promise<string> {
    return ticker;
  }

  // ========== LLM Activities ==========
  async extractMentionsFromTranscript(transcript: string): Promise<unknown[]> {
    return [];
  }

  // ========== Decision Point Activities ==========

  @Decision({ positiveLabel: 'weekday', negativeLabel: 'weekend' })
  async isWeekday(date: string): Promise<boolean> {
    const d = new Date(date);
    return d.getDay() !== 0 && d.getDay() !== 6;
  }

  @Decision({ positiveLabel: 'has transcript', negativeLabel: 'no transcript' })
  async hasTranscript(videoId: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'already processed', negativeLabel: 'needs processing' })
  async isVideoProcessed(videoId: string): Promise<boolean> {
    return false;
  }

  @Decision({ positiveLabel: 'has videos', negativeLabel: 'no videos' })
  async hasNewVideos(channelId: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'has prices', negativeLabel: 'missing prices' })
  async hasPriceData(ticker: string, date: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'has tickers', negativeLabel: 'no tickers' })
  async hasActiveTickers(): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'trigger extraction', negativeLabel: 'skip extraction' })
  async shouldTriggerExtraction(triggerFlag: boolean): Promise<boolean> {
    return triggerFlag;
  }
}
```

**Step 2: Commit**

```bash
git add -A
git commit -m "feat: add mock activities with @Decision decorators for graph building"
```

---

## Phase 2: Core Workflow Graphs

### Task 3: Create dailyPipelineWorkflow Graph Builder

**Files:**
- Create: `scripts/graph/workflows/dailyPipeline.ts`

This is the master orchestrator - the most important workflow to visualize.

**Step 1: Create dailyPipeline.ts**

```typescript
// scripts/graph/workflows/dailyPipeline.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

// Phase 1: Daily Price Sync
async function dailyPriceSyncWorkflow(date: string): Promise<{ skipped: boolean }> {
  if (!(await activities.isWeekday(date))) {
    return { skipped: true };
  }

  const tickers = await activities.getDistinctMentionTickers();
  if (!(await activities.hasActiveTickers())) {
    return { skipped: false };
  }

  for (const ticker of ['AAPL', 'TSLA']) { // Simulated loop
    await activities.backfillPricesForTicker(ticker);
  }

  return { skipped: false };
}

// Phase 2: Daily Validation
async function dailyValidationWorkflow(date: string): Promise<{ validated: number }> {
  const mentions = await activities.getMentionsWithPendingValidation(date);

  for (const mention of [{ id: '1' }]) { // Simulated
    const windows = await activities.getScoredWindowsForMention(mention.id);

    if (await activities.hasPriceData('AAPL', date)) {
      const price = await activities.getPrice('AAPL', date);
      await activities.saveOutcomesV2([]);
    }
  }

  return { validated: 1 };
}

// Phase 3: Daily Aggregations
async function dailyAggregationsWorkflow(date: string): Promise<{ skipped: boolean }> {
  if (!(await activities.isWeekday(date))) {
    return { skipped: true };
  }

  // Channel aggregations
  const channels = await activities.getAllChannels();
  for (const channel of [{ id: 'ch1' }]) {
    const features = await activities.calculateChannelFeatures(channel.id, date);
    await activities.saveChannelFeatures(features);
  }

  // Ticker aggregations
  const tickers = await activities.getActiveTickers(date);
  for (const ticker of ['AAPL']) {
    const agg = await activities.calculateTickerAggregation(ticker, date);
    await activities.saveTickerAggregation(agg);
  }

  return { skipped: false };
}

// Phase 4: Daily Feature Build
async function dailyFeatureBuildWorkflow(date: string): Promise<{ skipped: boolean }> {
  if (!(await activities.isWeekday(date))) {
    return { skipped: true };
  }

  const mentions = await activities.getMentionsForFeatureBuild(date);

  for (const mention of [{}]) {
    const features = await activities.buildPredictionFeatures(mention);
    await activities.savePredictionFeatures(features);
  }

  return { skipped: false };
}

// Master Pipeline
async function dailyPipelineWorkflow(date: string): Promise<void> {
  // Phase 1: Price Sync
  const priceSyncResult = await dailyPriceSyncWorkflow(date);

  // If weekend, skip all remaining phases
  if (priceSyncResult.skipped) {
    return;
  }

  // Phase 2: Validation
  await dailyValidationWorkflow(date);

  // Phase 3: Aggregations
  await dailyAggregationsWorkflow(date);

  // Phase 4: Feature Build
  await dailyFeatureBuildWorkflow(date);
}

async function main() {
  console.log('Building dailyPipelineWorkflow graph...');

  const result = await buildGraph(dailyPipelineWorkflow, {
    workflowArgs: ['2025-01-02'],
    splitNamesByWords: true,
  });

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(
    path.join(outputDir, 'daily-pipeline.mermaid'),
    result.mermaid
  );

  const html = generateViewerHtml(result.mermaid, 'Daily Pipeline Workflow');
  fs.writeFileSync(path.join(outputDir, 'daily-pipeline.html'), html);

  console.log('Execution paths:');
  result.pathDescriptions.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  console.log(`\nSaved to scripts/graph/output/daily-pipeline.html`);
}

main().catch(console.error);
```

**Step 2: Run and verify**

```bash
npx tsx scripts/graph/workflows/dailyPipeline.ts
```

Expected: Creates `scripts/graph/output/daily-pipeline.html` with weekend/weekday branching visible.

**Step 3: Commit**

```bash
git add -A
git commit -m "feat: add dailyPipelineWorkflow graph builder"
```

---

### Task 4: Create scrapeChannelsWorkflow Graph Builder

**Files:**
- Create: `scripts/graph/workflows/scrapeChannels.ts`

Shows the channel scraping hierarchy: scrapeChannels -> scrapeChannel -> extractVideo

**Step 1: Create scrapeChannels.ts**

```typescript
// scripts/graph/workflows/scrapeChannels.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

// extractVideoWorkflow
async function extractVideoWorkflow(videoId: string): Promise<void> {
  const video = await activities.getVideo(videoId);

  if (await activities.isVideoProcessed(videoId)) {
    return; // Skip already processed
  }

  if (await activities.hasTranscript(videoId)) {
    const transcript = await activities.getVideoTranscript(videoId);
    const mentions = await activities.extractMentionsFromTranscript(transcript!);

    for (const mention of [{ ticker: 'AAPL' }]) {
      await activities.normalizeTicker(mention.ticker);
    }

    await activities.saveMentions(mentions);
  }

  await activities.saveVideo({ ...video, processedAt: new Date() });
}

// scrapeChannelWorkflow
async function scrapeChannelWorkflow(
  channelId: string,
  triggerExtraction: boolean
): Promise<void> {
  await activities.upsertChannel({ id: channelId });

  const latestDate = await activities.getLatestVideoDate(channelId);
  const { videos } = await activities.listChannelVideos(channelId);

  if (!(await activities.hasNewVideos(channelId))) {
    return;
  }

  for (const video of [{ id: 'v1' }]) {
    await activities.saveVideo(video);

    if (await activities.shouldTriggerExtraction(triggerExtraction)) {
      await extractVideoWorkflow(video.id);
    }
  }
}

// scrapeChannelsWorkflow (top-level)
async function scrapeChannelsWorkflow(triggerExtraction: boolean): Promise<void> {
  const { channels } = await activities.loadChannelConfig();

  for (const channel of [{ id: 'ch1' }, { id: 'ch2' }]) {
    await scrapeChannelWorkflow(channel.id, triggerExtraction);
  }
}

async function main() {
  console.log('Building scrapeChannelsWorkflow graph...');

  const result = await buildGraph(scrapeChannelsWorkflow, {
    workflowArgs: [true],
    splitNamesByWords: true,
  });

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(
    path.join(outputDir, 'scrape-channels.mermaid'),
    result.mermaid
  );

  const html = generateViewerHtml(result.mermaid, 'Scrape Channels Workflow');
  fs.writeFileSync(path.join(outputDir, 'scrape-channels.html'), html);

  console.log('Execution paths:');
  result.pathDescriptions.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  console.log(`\nSaved to scripts/graph/output/scrape-channels.html`);
}

main().catch(console.error);
```

**Step 2: Run and verify**

```bash
npx tsx scripts/graph/workflows/scrapeChannels.ts
```

**Step 3: Commit**

```bash
git add -A
git commit -m "feat: add scrapeChannelsWorkflow graph builder"
```

---

### Task 5: Create backfillWorkflow Graph Builder

**Files:**
- Create: `scripts/graph/workflows/backfill.ts`

Shows the comprehensive backfill flow with pricing and scoring.

**Step 1: Create backfill.ts**

```typescript
// scripts/graph/workflows/backfill.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

async function backfillWorkflow(
  channelId: string,
  startDate: string,
  endDate: string
): Promise<void> {
  await activities.upsertChannel({ id: channelId });

  const { videos } = await activities.listChannelVideosInRange(channelId, startDate, endDate);

  for (const video of [{ id: 'v1', publishedAt: '2025-01-01' }]) {
    // Check if already processed
    if (await activities.isVideoProcessed(video.id)) {
      continue;
    }

    // Get transcript
    if (await activities.hasTranscript(video.id)) {
      const transcript = await activities.getVideoTranscript(video.id);

      // Extract mentions
      const mentions = await activities.extractMentionsFromTranscript(transcript!);
      await activities.saveMentions(mentions);

      // Fetch prices for scoring
      for (const mention of [{ ticker: 'AAPL' }]) {
        await activities.fetchPriceRange(mention.ticker, startDate, endDate);
        await activities.savePrices([]);

        // Score if prices available
        if (await activities.hasPriceData(mention.ticker, video.publishedAt)) {
          const price = await activities.getPrice(mention.ticker, video.publishedAt);
          await activities.saveOutcome({});
        }
      }
    }

    await activities.saveVideo({ ...video, processedAt: new Date() });
  }
}

async function backfillAllWorkflow(startDate: string, endDate: string): Promise<void> {
  const { channels } = await activities.loadChannelConfig();

  for (const channel of [{ id: 'ch1' }]) {
    await backfillWorkflow(channel.id, startDate, endDate);
  }
}

async function main() {
  console.log('Building backfillWorkflow graph...');

  const result = await buildGraph(backfillAllWorkflow, {
    workflowArgs: ['2024-01-01', '2024-12-31'],
    splitNamesByWords: true,
  });

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(
    path.join(outputDir, 'backfill.mermaid'),
    result.mermaid
  );

  const html = generateViewerHtml(result.mermaid, 'Backfill Workflow');
  fs.writeFileSync(path.join(outputDir, 'backfill.html'), html);

  console.log('Execution paths:');
  result.pathDescriptions.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  console.log(`\nSaved to scripts/graph/output/backfill.html`);
}

main().catch(console.error);
```

**Step 2: Run and verify**

```bash
npx tsx scripts/graph/workflows/backfill.ts
```

**Step 3: Commit**

```bash
git add -A
git commit -m "feat: add backfillWorkflow graph builder"
```

---

## Phase 3: Supporting Workflow Graphs

### Task 6: Create Remaining Workflow Graph Builders

**Files:**
- Create: `scripts/graph/workflows/trackPrices.ts`
- Create: `scripts/graph/workflows/buildFeatures.ts`
- Create: `scripts/graph/workflows/refreshTickers.ts`

**Step 1: Create trackPrices.ts**

```typescript
// scripts/graph/workflows/trackPrices.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

async function trackPricesWorkflow(date: string): Promise<void> {
  const tickers = await activities.getRecentMentionTickers();

  if (!(await activities.hasActiveTickers())) {
    return;
  }

  // Batch fetch
  const prices = await activities.fetchDailyPrices(tickers, date);
  await activities.savePrices(prices);
}

async function main() {
  console.log('Building trackPricesWorkflow graph...');

  const result = await buildGraph(trackPricesWorkflow, {
    workflowArgs: ['2025-01-02'],
    splitNamesByWords: true,
  });

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(path.join(outputDir, 'track-prices.mermaid'), result.mermaid);
  const html = generateViewerHtml(result.mermaid, 'Track Prices Workflow');
  fs.writeFileSync(path.join(outputDir, 'track-prices.html'), html);

  console.log('Execution paths:');
  result.pathDescriptions.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  console.log(`\nSaved to scripts/graph/output/track-prices.html`);
}

main().catch(console.error);
```

**Step 2: Create buildFeatures.ts**

```typescript
// scripts/graph/workflows/buildFeatures.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

async function buildFeaturesWorkflow(): Promise<void> {
  const channels = await activities.getAllChannels();

  for (const channel of [{ id: 'ch1' }]) {
    // Multiple time windows
    for (const window of [7, 30, 90, 180]) {
      const mentions = await activities.getMentionsWithOutcomesForChannel(channel.id, window);
      const videoCount = await activities.getVideoCountForChannel(channel.id, window);
    }

    await activities.saveChannelFeatures({});
  }
}

async function main() {
  console.log('Building buildFeaturesWorkflow graph...');

  const result = await buildGraph(buildFeaturesWorkflow, {
    workflowArgs: [],
    splitNamesByWords: true,
  });

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  fs.writeFileSync(path.join(outputDir, 'build-features.mermaid'), result.mermaid);
  const html = generateViewerHtml(result.mermaid, 'Build Features Workflow');
  fs.writeFileSync(path.join(outputDir, 'build-features.html'), html);

  console.log(`Saved to scripts/graph/output/build-features.html`);
}

main().catch(console.error);
```

**Step 3: Create refreshTickers.ts**

```typescript
// scripts/graph/workflows/refreshTickers.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

async function refreshValidTickersWorkflow(): Promise<void> {
  const tickers = await activities.fetchTiingoSupportedTickers();
  await activities.upsertValidTickers(tickers);
}

async function refreshChannelMetadataWorkflow(): Promise<void> {
  const channels = await activities.getAllChannels();

  for (const channel of [{ id: 'ch1' }]) {
    const metadata = await activities.fetchChannelMetadata(channel.id);
    await activities.updateChannelMetadata(channel.id, metadata);
  }
}

async function main() {
  console.log('Building refresh workflows graphs...');

  const outputDir = path.join(import.meta.dirname, '..', 'output');
  fs.mkdirSync(outputDir, { recursive: true });

  // Tickers
  const tickerResult = await buildGraph(refreshValidTickersWorkflow, {
    workflowArgs: [],
    splitNamesByWords: true,
  });
  fs.writeFileSync(path.join(outputDir, 'refresh-tickers.mermaid'), tickerResult.mermaid);
  fs.writeFileSync(
    path.join(outputDir, 'refresh-tickers.html'),
    generateViewerHtml(tickerResult.mermaid, 'Refresh Valid Tickers Workflow')
  );

  // Channel metadata
  const metaResult = await buildGraph(refreshChannelMetadataWorkflow, {
    workflowArgs: [],
    splitNamesByWords: true,
  });
  fs.writeFileSync(path.join(outputDir, 'refresh-metadata.mermaid'), metaResult.mermaid);
  fs.writeFileSync(
    path.join(outputDir, 'refresh-metadata.html'),
    generateViewerHtml(metaResult.mermaid, 'Refresh Channel Metadata Workflow')
  );

  console.log('Saved to scripts/graph/output/refresh-*.html');
}

main().catch(console.error);
```

**Step 4: Run all and verify**

```bash
npx tsx scripts/graph/workflows/trackPrices.ts
npx tsx scripts/graph/workflows/buildFeatures.ts
npx tsx scripts/graph/workflows/refreshTickers.ts
```

**Step 5: Commit**

```bash
git add -A
git commit -m "feat: add supporting workflow graph builders"
```

---

## Phase 4: Master Build Script

### Task 7: Create Build-All Script and Index Page

**Files:**
- Create: `scripts/graph/build-all.ts`
- Create: `scripts/graph/index-template.ts`

**Step 1: Create build-all.ts**

```typescript
// scripts/graph/build-all.ts

import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const workflows = [
  'dailyPipeline',
  'scrapeChannels',
  'backfill',
  'trackPrices',
  'buildFeatures',
  'refreshTickers',
];

console.log('Building all workflow graphs...\n');

for (const workflow of workflows) {
  console.log(`Building ${workflow}...`);
  try {
    execSync(`npx tsx scripts/graph/workflows/${workflow}.ts`, {
      stdio: 'inherit',
      cwd: process.cwd(),
    });
  } catch (error) {
    console.error(`Failed to build ${workflow}`);
  }
  console.log('');
}

// Generate index page
const outputDir = path.join(import.meta.dirname, 'output');
const files = fs.readdirSync(outputDir).filter(f => f.endsWith('.html') && f !== 'index.html');

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Alpha Workflow Graphs</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      max-width: 800px;
      margin: 50px auto;
      padding: 20px;
      background: #f5f5f5;
    }
    h1 { color: #333; border-bottom: 2px solid #007acc; padding-bottom: 10px; }
    .workflow-list { list-style: none; padding: 0; }
    .workflow-list li {
      background: white;
      margin: 10px 0;
      padding: 15px 20px;
      border-radius: 8px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .workflow-list a {
      color: #007acc;
      text-decoration: none;
      font-size: 18px;
      font-weight: 500;
    }
    .workflow-list a:hover { text-decoration: underline; }
    .description { color: #666; font-size: 14px; margin-top: 5px; }
    .generated { color: #999; font-size: 12px; margin-top: 20px; }
  </style>
</head>
<body>
  <h1>Alpha Workflow Graphs</h1>
  <p>Interactive workflow visualizations generated with <a href="https://github.com/mavdi/temporalio-graphs">temporalio-graphs</a></p>

  <ul class="workflow-list">
    ${files.map(f => {
      const name = f.replace('.html', '').replace(/-/g, ' ');
      const descriptions: Record<string, string> = {
        'daily pipeline': 'Master orchestrator for daily processing (price sync, validation, aggregations, features)',
        'scrape channels': 'Channel scraping hierarchy with video extraction',
        'backfill': 'Historical data backfill with pricing and scoring',
        'track prices': 'Daily price tracking for active tickers',
        'build features': 'Channel feature calculation across time windows',
        'refresh tickers': 'Tiingo ticker list refresh',
        'refresh metadata': 'YouTube channel metadata refresh',
      };
      return `<li>
        <a href="${f}">${name.charAt(0).toUpperCase() + name.slice(1)}</a>
        <div class="description">${descriptions[name] || ''}</div>
      </li>`;
    }).join('\n    ')}
  </ul>

  <p class="generated">Generated: ${new Date().toISOString()}</p>
</body>
</html>`;

fs.writeFileSync(path.join(outputDir, 'index.html'), indexHtml);
console.log('\nAll graphs built! Open scripts/graph/output/index.html to explore.');
```

**Step 2: Add npm script to package.json**

Add to `package.json` scripts section:
```json
"graph": "tsx scripts/graph/build-all.ts"
```

**Step 3: Run and verify**

```bash
npm run graph
```

Then open `scripts/graph/output/index.html` in browser.

**Step 4: Commit**

```bash
git add -A
git commit -m "feat: add build-all script with index page for workflow graphs"
```

---

## Phase 5: Verification and Polish

### Task 8: Test All Graphs and Fix Any Issues

**Step 1: Run the full build**

```bash
npm run graph
```

**Step 2: Open and verify each graph**

```bash
# Open in default browser (Linux)
xdg-open scripts/graph/output/index.html
# Or on macOS: open scripts/graph/output/index.html
```

Verify for each graph:
- [ ] Graph loads without errors
- [ ] Decision nodes show diamond shapes
- [ ] Branch labels (yes/no, weekday/weekend) are visible
- [ ] All paths are captured
- [ ] Animation works (click Play button)

**Step 3: Fix any issues found**

If issues are found, update the relevant workflow file and re-run.

**Step 4: Final commit**

```bash
git add -A
git commit -m "chore: finalize workflow graph visualizations"
```

---

## Summary

**Total Tasks:** 8
**Estimated Phases:** 5

**Deliverables:**
1. `scripts/graph/activities/index.ts` - Mock activities with @Decision decorators
2. `scripts/graph/workflows/*.ts` - Individual workflow graph builders
3. `scripts/graph/build-all.ts` - Master build script
4. `scripts/graph/output/index.html` - Index page linking all graphs
5. `scripts/graph/output/*.html` - Interactive HTML viewers for each workflow

**To explore:**
```bash
npm run graph
xdg-open scripts/graph/output/index.html
```

**Workflow graphs generated:**
- Daily Pipeline (master orchestrator with weekend branching)
- Scrape Channels (3-level hierarchy)
- Backfill (comprehensive with pricing/scoring)
- Track Prices (simple with early-exit)
- Build Features (multi-window aggregation)
- Refresh Tickers (simple sequential)
- Refresh Metadata (simple loop)
