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
