import { Client, Connection } from '@temporalio/client';
import { getConfig } from '../config/env.js';
import { dailyFeatureBuildWorkflow } from '../workflows/dailyFeatureBuild.js';

async function main() {
  const config = getConfig();

  const connection = await Connection.connect({
    address: config.temporalAddress,
  });

  const client = new Client({
    connection,
    namespace: config.temporalNamespace,
  });

  // Use today's date or a weekday if today is weekend
  const today = new Date();
  const day = today.getDay();
  // If weekend, use Friday
  if (day === 0) today.setDate(today.getDate() - 2);
  if (day === 6) today.setDate(today.getDate() - 1);

  const date = today.toISOString().split('T')[0];

  console.log(`Starting feature build for ${date}`);

  const handle = await client.workflow.start(dailyFeatureBuildWorkflow, {
    args: [date],
    taskQueue: config.temporalTaskQueue,
    workflowId: `feature-build-${Date.now()}`,
  });

  console.log(`Started workflow: ${handle.workflowId}`);
  console.log('Waiting for completion...');

  const result = await handle.result();

  console.log('Feature build complete!');
  console.log(`Mentions processed: ${result.mentionsProcessed}`);
  console.log(`Errors: ${result.errors.length}`);
  if (result.errors.length > 0) {
    console.log('Error details:', result.errors.slice(0, 10));
  }
}

main().catch((err) => {
  console.error('Feature build failed:', err);
  process.exit(1);
});
