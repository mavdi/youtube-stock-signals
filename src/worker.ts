import { Worker, NativeConnection } from '@temporalio/worker';
import { getConfig } from './config/env.js';
import { createDatabase } from './lib/db.js';
import {
  listChannelVideos,
  listChannelVideosInRange,
  getVideoTranscript,
  loadChannelConfig,
} from './activities/youtube.js';
import { createDbActivities } from './activities/db.js';
import { extractMentionsFromTranscript } from './activities/ollama.js';
import { fetchDailyPrices, fetchPriceRange } from './activities/tiingo.js';

async function run() {
  const config = getConfig();

  // Initialize database
  const db = createDatabase(config.databasePath);
  console.log(`Database initialized at ${config.databasePath}`);

  // Create database activities with the db instance
  const dbActivities = createDbActivities(db);

  // Create Temporal connection
  const connection = await NativeConnection.connect({
    address: config.temporalAddress,
  });

  // Create worker
  const worker = await Worker.create({
    connection,
    namespace: config.temporalNamespace,
    taskQueue: config.temporalTaskQueue,
    workflowsPath: new URL('./workflows/index.js', import.meta.url).pathname,
    activities: {
      // YouTube activities
      listChannelVideos,
      listChannelVideosInRange,
      getVideoTranscript,
      loadChannelConfig,
      // Database activities
      ...dbActivities,
      // Ollama activities
      extractMentionsFromTranscript,
      // Tiingo activities
      fetchDailyPrices,
      fetchPriceRange,
    },
  });

  console.log(`Worker started, listening on task queue: ${config.temporalTaskQueue}`);

  // Handle shutdown
  process.on('SIGINT', async () => {
    console.log('Shutting down worker...');
    await worker.shutdown();
    db.close();
    process.exit(0);
  });

  await worker.run();
}

run().catch((err) => {
  console.error('Worker failed:', err);
  process.exit(1);
});
