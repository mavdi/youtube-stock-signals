import { Worker, NativeConnection } from '@temporalio/worker';
import { getConfig } from './config/env.js';
import { initDatabase } from './lib/db.js';
import {
  listChannelVideos,
  listChannelVideosInRange,
  getVideoTranscript,
  loadChannelConfig,
} from './activities/youtube.js';
import { createDbActivities } from './activities/db.js';
import { extractMentionsFromTranscript } from './activities/ollama.js';
import { fetchDailyPrices, fetchPriceRange } from './activities/tiingo.js';
import {
  upsertValidTickers,
  lookupValidTicker,
  logUnknownTicker,
  getUnknownTickers,
  normalizeTicker,
} from './activities/tickers.js';
import {
  parseTiingoTickersCsv,
  fetchTiingoSupportedTickers,
} from './activities/tiingo-tickers.js';
import { createPriceActivities } from './activities/prices.js';
import {
  getChannelAccuracy,
  getActiveTickers,
  getTickerMentionsWithChannelAccuracy,
  saveChannelFeatures,
  saveTickerAggregation,
  calculateChannelFeatures,
  calculateTickerAggregation,
  getAllChannels,
} from './activities/aggregations.js';
import * as featureActivities from './activities/features.js';

/**
 * Validates that all required environment variables are set
 * @throws {Error} if any required environment variables are missing
 */
function validateRequiredEnv(): void {
  const required = ['TIINGO_API_KEY'];
  const missing = required.filter(key => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}`
    );
  }
}

async function run() {
  // Validate required environment variables before starting
  validateRequiredEnv();

  const config = getConfig();

  // Initialize database (sets global singleton for activities that use getDatabase())
  const db = initDatabase(config.databasePath);
  console.log(`Database initialized at ${config.databasePath}`);

  // Create database activities with the db instance
  const dbActivities = createDbActivities(db);

  // Create price activities with the db instance
  const priceActivities = createPriceActivities(dbActivities);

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
      // Ticker activities
      upsertValidTickers,
      lookupValidTicker,
      logUnknownTicker,
      getUnknownTickers,
      normalizeTicker,
      // Tiingo ticker activities
      parseTiingoTickersCsv,
      fetchTiingoSupportedTickers,
      // Price activities
      ...priceActivities,
      // Aggregation activities
      getChannelAccuracy,
      getActiveTickers,
      getTickerMentionsWithChannelAccuracy,
      saveChannelFeatures,
      saveTickerAggregation,
      calculateChannelFeatures,
      calculateTickerAggregation,
      getAllChannels,
      // Feature activities
      ...featureActivities,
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
