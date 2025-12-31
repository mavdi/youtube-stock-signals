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
