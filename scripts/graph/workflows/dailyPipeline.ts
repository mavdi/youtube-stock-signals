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
