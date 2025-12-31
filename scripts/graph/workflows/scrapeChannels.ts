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
  // Record activity call (result is undefined in mock mode)
  await activities.getVideo(videoId);

  if (await activities.isVideoProcessed(videoId)) {
    return; // Skip already processed
  }

  if (await activities.hasTranscript(videoId)) {
    await activities.getVideoTranscript(videoId);
    await activities.extractMentionsFromTranscript('mock-transcript');

    // Use static array for graph building (simulates iterating over mentions)
    for (const mention of [{ ticker: 'AAPL' }]) {
      await activities.normalizeTicker(mention.ticker);
    }

    await activities.saveMentions([]);
  }

  await activities.saveVideo({ id: videoId, processedAt: new Date() });
}

// scrapeChannelWorkflow
async function scrapeChannelWorkflow(
  channelId: string,
  triggerExtraction: boolean
): Promise<void> {
  await activities.upsertChannel({ id: channelId });

  // Record activities (results are undefined in mock mode)
  await activities.getLatestVideoDate(channelId);
  await activities.listChannelVideos(channelId);

  if (!(await activities.hasNewVideos(channelId))) {
    return;
  }

  // Use static array for graph building (simulates iterating over videos)
  for (const video of [{ id: 'v1' }]) {
    await activities.saveVideo(video);

    if (await activities.shouldTriggerExtraction(triggerExtraction)) {
      await extractVideoWorkflow(video.id);
    }
  }
}

// scrapeChannelsWorkflow (top-level)
async function scrapeChannelsWorkflow(triggerExtraction: boolean): Promise<void> {
  // Call activity to record in graph (result is undefined in mock mode)
  await activities.loadChannelConfig();

  // Use static array for graph building (simulates iterating over channels)
  // Note: Using single channel to get cleaner graph - real workflow iterates all channels
  for (const channel of [{ id: 'ch1' }]) {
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
  console.log(`\nGenerated: scripts/graph/output/scrape-channels.html`);
}

main().catch(console.error);
