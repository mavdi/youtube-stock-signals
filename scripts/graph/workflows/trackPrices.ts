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
