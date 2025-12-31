// scripts/graph/workflows/backfill.ts

import { buildGraph, generateViewerHtml, createMockActivities } from 'temporalio-graphs';
import { MockActivities } from '../activities/index.js';
import * as fs from 'fs';
import * as path from 'path';

const instance = new MockActivities();
const activities = createMockActivities<MockActivities>({
  activitiesClass: instance,
});

/**
 * backfillWorkflow - Comprehensive backfill for a single channel
 *
 * Processes videos in a date range, extracting mentions and scoring them
 * with historical price data.
 */
async function backfillWorkflow(
  channelId: string,
  startDate: string,
  endDate: string
): Promise<void> {
  // Ensure channel exists
  await activities.upsertChannel({ id: channelId });

  // Fetch all videos in date range
  await activities.listChannelVideosInRange(channelId, startDate, endDate);

  // Process each video (using static array for graph building)
  for (const video of [{ id: 'v1', publishedAt: '2025-01-01' }]) {
    // Check if already processed
    if (await activities.isVideoProcessed(video.id)) {
      continue; // Skip already processed videos
    }

    // Save video if new
    await activities.saveVideo(video);

    // Check for transcript - branch point for video processing
    if (!(await activities.hasTranscript(video.id))) {
      // No transcript available - mark as processed and continue
      await activities.saveVideo({ ...video, processedAt: new Date() });
      continue;
    }

    // Get transcript
    await activities.getVideoTranscript(video.id);

    // Extract mentions using LLM
    await activities.extractMentionsFromTranscript('mock-transcript');
    await activities.saveMentions([]);

    // Process each mention for pricing and scoring
    for (const mention of [{ ticker: 'AAPL' }]) {
      // Fetch historical prices for scoring
      await activities.fetchPriceRange(mention.ticker, startDate, endDate);
      await activities.savePrices([]);

      // Score if price data available - branch point for scoring
      if (!(await activities.hasPriceData(mention.ticker, video.publishedAt))) {
        // No price data - skip scoring for this mention
        continue;
      }

      // Get prices at video date and check date
      await activities.getPrice(mention.ticker, video.publishedAt);
      await activities.getPrice(mention.ticker, endDate); // Score at end date
      await activities.saveOutcome({});
    }

    // Mark video as processed
    await activities.saveVideo({ ...video, processedAt: new Date() });
  }
}

/**
 * backfillAllWorkflow - Orchestrates backfill for all channels
 *
 * Loads channel config and runs backfillWorkflow for each channel
 * in the specified date range.
 */
async function backfillAllWorkflow(startDate: string, endDate: string): Promise<void> {
  // Load all channels from config
  await activities.loadChannelConfig();

  // Process each channel (using single channel for cleaner graph)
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
  console.log(`\nGenerated: scripts/graph/output/backfill.html`);
}

main().catch(console.error);
