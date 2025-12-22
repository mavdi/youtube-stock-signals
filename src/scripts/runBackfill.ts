import { Client, Connection } from '@temporalio/client';
import { getConfig } from '../config/env.js';
import { backfillAllWorkflow } from '../workflows/backfillAll.js';

async function main() {
  const config = getConfig();

  const connection = await Connection.connect({
    address: config.temporalAddress,
  });

  const client = new Client({
    connection,
    namespace: config.temporalNamespace,
  });

  // Parse command line args
  const args = process.argv.slice(2);
  const startDate =
    args[0] ||
    new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]; // Default: 1 year ago
  const endDate = args[1] || new Date().toISOString().split('T')[0]; // Default: today

  console.log(`Starting backfill from ${startDate} to ${endDate}`);

  const handle = await client.workflow.start(backfillAllWorkflow, {
    args: [
      {
        configPath: './src/config/channels.json',
        startDate,
        endDate,
        maxVideosPerChannel: config.maxVideosPerChannel,
        tiingoApiKey: config.tiingoApiKey,
        checkDays: config.accuracyCheckDays,
        thresholdPct: config.accuracyThresholdPct,
      },
    ],
    taskQueue: config.temporalTaskQueue,
    workflowId: `backfill-all-${Date.now()}`,
  });

  console.log(`Started workflow: ${handle.workflowId}`);
  console.log('Waiting for completion...');

  const result = await handle.result();

  console.log('Backfill complete!');
  console.log(`Channels processed: ${result.channelsProcessed}`);
  console.log(`Total videos processed: ${result.totalVideosProcessed}`);
  console.log(`Total mentions extracted: ${result.totalMentionsExtracted}`);
  console.log(`Total mentions scored: ${result.totalMentionsScored}`);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
