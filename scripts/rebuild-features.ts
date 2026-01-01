/**
 * Rebuild channel_features and prediction_features tables
 *
 * This script:
 * 1. Identifies all unique dates from mentions
 * 2. Calculates channel_features for each channel on each date
 * 3. Calculates ticker_aggregations for each ticker on each date
 * 4. Rebuilds prediction_features with proper accuracy values
 *
 * Run with: npx tsx scripts/rebuild-features.ts
 */

import Database from 'better-sqlite3';
import { calculateSmoothedAccuracy } from '../src/lib/aggregations.js';
import { addDays } from '../src/lib/scoring.js';

const DB_PATH = process.env.ALPHA_DB_PATH || './data/alpha.db';

interface ChannelRow {
  id: string;
  name: string;
}

interface MentionDateRow {
  mention_date: string;
}

function main() {
  console.log('=== Rebuild Features ===\n');
  console.log(`Database: ${DB_PATH}\n`);

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');

  // Step 1: Get all channels
  console.log('Step 1: Getting channels...');
  const channels = db.prepare('SELECT id, name FROM channels').all() as ChannelRow[];
  console.log(`  Found ${channels.length} channels\n`);

  // Step 2: Get all unique mention dates
  console.log('Step 2: Getting unique mention dates...');
  const mentionDates = db.prepare(`
    SELECT DISTINCT mention_date
    FROM mentions
    WHERE mention_date IS NOT NULL
    ORDER BY mention_date
  `).all() as MentionDateRow[];
  console.log(`  Found ${mentionDates.length} unique dates\n`);

  // Step 3: Build channel_features for each channel on each date
  console.log('Step 3: Building channel_features...');

  const insertChannelFeatures = db.prepare(`
    INSERT INTO channel_features (
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d, accuracy_trend,
      videos_7d, videos_30d,
      videos_per_day_7d, videos_per_day_30d, velocity_trend,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, avg_confidence_30d,
      unique_tickers_7d, unique_tickers_30d
    )
    VALUES (
      @channelId, @date,
      @accuracy7d, @accuracy30d, @accuracy90d, @accuracy180d, @accuracyTrend,
      @videos7d, @videos30d,
      @videosPerDay7d, @videosPerDay30d, @velocityTrend,
      @mentionsPerVideo7d, @mentionsPerVideo30d,
      @avgConfidence7d, @avgConfidence30d,
      @uniqueTickers7d, @uniqueTickers30d
    )
    ON CONFLICT(channel_id, date) DO UPDATE SET
      accuracy_7d = excluded.accuracy_7d,
      accuracy_30d = excluded.accuracy_30d,
      accuracy_90d = excluded.accuracy_90d,
      accuracy_180d = excluded.accuracy_180d,
      accuracy_trend = excluded.accuracy_trend,
      videos_7d = excluded.videos_7d,
      videos_30d = excluded.videos_30d,
      videos_per_day_7d = excluded.videos_per_day_7d,
      videos_per_day_30d = excluded.videos_per_day_30d,
      velocity_trend = excluded.velocity_trend,
      mentions_per_video_7d = excluded.mentions_per_video_7d,
      mentions_per_video_30d = excluded.mentions_per_video_30d,
      avg_confidence_7d = excluded.avg_confidence_7d,
      avg_confidence_30d = excluded.avg_confidence_30d,
      unique_tickers_7d = excluded.unique_tickers_7d,
      unique_tickers_30d = excluded.unique_tickers_30d
  `);

  // Prepare accuracy query - only includes MATURE outcomes (known by snapshot date)
  const getAccuracyStmt = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = ?
      AND o.mention_date <= ?
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
  `);

  const getVideoCountStmt = db.prepare(`
    SELECT COUNT(*) as count
    FROM videos
    WHERE channel_id = ?
      AND date(published_at) >= ?
      AND date(published_at) <= ?
  `);

  const getMentionStatsStmt = db.prepare(`
    SELECT
      COUNT(*) as total,
      AVG(m.confidence) as avgConfidence,
      COUNT(DISTINCT m.ticker) as uniqueTickers
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND date(v.published_at) >= ?
      AND date(v.published_at) <= ?
  `);

  function getChannelAccuracy(channelId: string, date: string, windowDays: number): { total: number; hits: number; smoothed: number } {
    const result = getAccuracyStmt.get(channelId, windowDays, date, date) as { total: number; hits: number | null };
    const total = result.total ?? 0;
    const hits = result.hits ?? 0;
    const smoothed = calculateSmoothedAccuracy(hits, total, 0.5);
    return { total, hits, smoothed: smoothed.smoothed };
  }

  let channelFeaturesCount = 0;
  const totalOps = channels.length * mentionDates.length;

  const insertMany = db.transaction((batch: any[]) => {
    for (const row of batch) {
      insertChannelFeatures.run(row);
    }
  });

  let batch: any[] = [];
  const batchSize = 500;

  for (const channel of channels) {
    for (const { mention_date } of mentionDates) {
      const date = mention_date;
      const start7d = addDays(date + 'T12:00:00Z', -7);
      const start30d = addDays(date + 'T12:00:00Z', -30);

      // Get accuracy for each window
      const acc7d = getChannelAccuracy(channel.id, date, 7);
      const acc30d = getChannelAccuracy(channel.id, date, 30);
      const acc90d = getChannelAccuracy(channel.id, date, 90);
      const acc180d = getChannelAccuracy(channel.id, date, 180);

      // Get video counts
      const videos7d = (getVideoCountStmt.get(channel.id, start7d, date) as { count: number }).count;
      const videos30d = (getVideoCountStmt.get(channel.id, start30d, date) as { count: number }).count;

      // Get mention stats
      const mentionStats7d = getMentionStatsStmt.get(channel.id, start7d, date) as { total: number; avgConfidence: number | null; uniqueTickers: number };
      const mentionStats30d = getMentionStatsStmt.get(channel.id, start30d, date) as { total: number; avgConfidence: number | null; uniqueTickers: number };

      // Calculate velocity metrics
      const videosPerDay7d = videos7d / 7;
      const videosPerDay30d = videos30d / 30;
      const velocityTrend = videosPerDay30d > 0 ? videosPerDay7d / videosPerDay30d : null;

      // Calculate accuracy trend (30d vs 90d)
      const accuracyTrend = acc90d.smoothed > 0 ? (acc30d.smoothed - acc90d.smoothed) / acc90d.smoothed : null;

      batch.push({
        channelId: channel.id,
        date,
        accuracy7d: acc7d.smoothed,
        accuracy30d: acc30d.smoothed,
        accuracy90d: acc90d.smoothed,
        accuracy180d: acc180d.smoothed,
        accuracyTrend,
        videos7d,
        videos30d,
        videosPerDay7d,
        videosPerDay30d,
        velocityTrend,
        mentionsPerVideo7d: videos7d > 0 ? mentionStats7d.total / videos7d : null,
        mentionsPerVideo30d: videos30d > 0 ? mentionStats30d.total / videos30d : null,
        avgConfidence7d: mentionStats7d.avgConfidence,
        avgConfidence30d: mentionStats30d.avgConfidence,
        uniqueTickers7d: mentionStats7d.uniqueTickers,
        uniqueTickers30d: mentionStats30d.uniqueTickers,
      });

      channelFeaturesCount++;

      if (batch.length >= batchSize) {
        insertMany(batch);
        batch = [];
        process.stdout.write(`\r  Processed ${channelFeaturesCount}/${totalOps} channel-date combinations`);
      }
    }
  }

  // Final batch
  if (batch.length > 0) {
    insertMany(batch);
  }

  console.log(`\n  Created ${channelFeaturesCount} channel_features rows\n`);

  // Step 4: Verify channel_features
  console.log('Step 4: Verifying channel_features...');
  const cfStats = db.prepare(`
    SELECT
      COUNT(*) as total,
      AVG(accuracy_30d) as avgAccuracy30d,
      MIN(accuracy_30d) as minAccuracy30d,
      MAX(accuracy_30d) as maxAccuracy30d
    FROM channel_features
  `).get() as { total: number; avgAccuracy30d: number; minAccuracy30d: number; maxAccuracy30d: number };

  console.log(`  Total rows: ${cfStats.total}`);
  console.log(`  accuracy_30d range: ${cfStats.minAccuracy30d?.toFixed(3)} - ${cfStats.maxAccuracy30d?.toFixed(3)}`);
  console.log(`  accuracy_30d avg: ${cfStats.avgAccuracy30d?.toFixed(3)}\n`);

  // Step 5: Rebuild prediction_features
  console.log('Step 5: Rebuilding prediction_features...');

  // Get all mentions that need features
  const mentions = db.prepare(`
    SELECT
      m.id as mentionId,
      m.ticker,
      v.channel_id as channelId,
      m.mention_date as mentionDate,
      m.sentiment,
      m.confidence
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    WHERE m.mention_date IS NOT NULL
    ORDER BY m.mention_date
  `).all() as Array<{
    mentionId: number;
    ticker: string;
    channelId: string;
    mentionDate: string;
    sentiment: string;
    confidence: number;
  }>;

  console.log(`  Found ${mentions.length} mentions to process`);

  // Get channel features for a mention (day before mention date)
  const getChannelFeaturesStmt = db.prepare(`
    SELECT
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d,
      accuracy_trend, velocity_trend, avg_confidence_30d,
      videos_30d, unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ?
      AND date <= ?
      AND date >= ?
    ORDER BY date DESC
    LIMIT 1
  `);

  // Get outcomes for a mention
  const getOutcomesStmt = db.prepare(`
    SELECT window_days, hit FROM outcomes WHERE mention_id = ?
  `);

  // Get channel sample size
  const getSampleSizeStmt = db.prepare(`
    SELECT COUNT(*) as total
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND o.window_days = 30
      AND date(o.mention_date, '+30 days') <= ?
  `);

  // Get channel-ticker cross features
  const getCrossStmt = db.prepare(`
    SELECT
      o.window_days,
      COUNT(*) as count,
      SUM(o.hit) as hits
    FROM outcomes o
    JOIN mentions m ON o.mention_id = m.id
    JOIN videos v ON m.video_id = v.id
    WHERE v.channel_id = ?
      AND UPPER(m.ticker) = UPPER(?)
      AND o.mention_date < ?
      AND date(o.mention_date, '+' || o.window_days || ' days') <= ?
    GROUP BY o.window_days
  `);

  const updatePredictionFeatures = db.prepare(`
    UPDATE prediction_features SET
      hit_7d = @hit7d,
      hit_14d = @hit14d,
      hit_30d = @hit30d,
      hit_90d = @hit90d,
      hit_180d = @hit180d,
      channel_accuracy_7d = @channelAccuracy7d,
      channel_accuracy_30d = @channelAccuracy30d,
      channel_accuracy_90d = @channelAccuracy90d,
      channel_accuracy_trend = @channelAccuracyTrend,
      channel_velocity_trend = @channelVelocityTrend,
      channel_avg_confidence_30d = @channelAvgConfidence30d,
      channel_videos_30d = @channelVideos30d,
      channel_unique_tickers_30d = @channelUniqueTickers30d,
      channel_ticker_hit_rate_7d = @channelTickerHitRate7d,
      channel_ticker_hit_rate_30d = @channelTickerHitRate30d,
      channel_ticker_hit_rate_90d = @channelTickerHitRate90d,
      channel_ticker_hit_rate_180d = @channelTickerHitRate180d,
      channel_ticker_count = @channelTickerCount,
      channel_is_new = @channelIsNew,
      channel_sample_size = @channelSampleSize,
      features_built_at = @featuresBuiltAt
    WHERE mention_id = @mentionId
  `);

  const MIN_PREDICTIONS_FOR_ACCURACY = 5;
  const MIN_PREDICTIONS_FOR_ESTABLISHED = 20;
  const MAX_FEATURE_AGE_DAYS = 7;

  let updatedCount = 0;
  const updateBatch: any[] = [];

  const runUpdates = db.transaction((batch: any[]) => {
    for (const row of batch) {
      updatePredictionFeatures.run(row);
    }
  });

  for (const mention of mentions) {
    const lookupDate = addDays(mention.mentionDate + 'T12:00:00Z', -1);
    const minDate = addDays(lookupDate + 'T12:00:00Z', -MAX_FEATURE_AGE_DAYS);

    // Get channel features
    const cfRow = getChannelFeaturesStmt.get(mention.channelId, lookupDate, minDate) as {
      accuracy_7d: number | null;
      accuracy_30d: number | null;
      accuracy_90d: number | null;
      accuracy_180d: number | null;
      accuracy_trend: number | null;
      velocity_trend: number | null;
      avg_confidence_30d: number | null;
      videos_30d: number | null;
      unique_tickers_30d: number | null;
    } | undefined;

    // Get outcomes
    const outcomes = getOutcomesStmt.all(mention.mentionId) as Array<{ window_days: number; hit: number }>;
    const outcomeMap = new Map(outcomes.map(o => [o.window_days, o.hit]));

    // Get sample size
    const sampleInfo = getSampleSizeStmt.get(mention.channelId, lookupDate) as { total: number };
    const sampleSize = sampleInfo?.total ?? 0;
    const isNew = !cfRow || sampleSize < MIN_PREDICTIONS_FOR_ESTABLISHED;

    // Get cross features
    const crossResults = getCrossStmt.all(mention.channelId, mention.ticker, mention.mentionDate, mention.mentionDate) as Array<{
      window_days: number;
      count: number;
      hits: number;
    }>;
    const crossMap = new Map(crossResults.map(r => [r.window_days, r]));

    function getCrossHitRate(windowDays: number): number | null {
      const data = crossMap.get(windowDays);
      if (!data || data.count < MIN_PREDICTIONS_FOR_ACCURACY) return null;
      return data.hits / data.count;
    }

    // Count unique mentions for cross features
    const crossCount = crossResults.reduce((sum, r) => sum + r.count, 0) / (crossResults.length || 1);

    updateBatch.push({
      mentionId: mention.mentionId,
      hit7d: outcomeMap.get(7) ?? null,
      hit14d: outcomeMap.get(14) ?? null,
      hit30d: outcomeMap.get(30) ?? null,
      hit90d: outcomeMap.get(90) ?? null,
      hit180d: outcomeMap.get(180) ?? null,
      channelAccuracy7d: cfRow?.accuracy_7d ?? 0.5,
      channelAccuracy30d: cfRow?.accuracy_30d ?? 0.5,
      channelAccuracy90d: cfRow?.accuracy_90d ?? 0.5,
      channelAccuracyTrend: cfRow?.accuracy_trend ?? 0,
      channelVelocityTrend: cfRow?.velocity_trend ?? 1,
      channelAvgConfidence30d: cfRow?.avg_confidence_30d ?? 0.5,
      channelVideos30d: cfRow?.videos_30d ?? 0,
      channelUniqueTickers30d: cfRow?.unique_tickers_30d ?? 0,
      channelTickerHitRate7d: getCrossHitRate(7),
      channelTickerHitRate30d: getCrossHitRate(30),
      channelTickerHitRate90d: getCrossHitRate(90),
      channelTickerHitRate180d: getCrossHitRate(180),
      channelTickerCount: Math.round(crossCount),
      channelIsNew: isNew ? 1 : 0,
      channelSampleSize: sampleSize,
      featuresBuiltAt: new Date().toISOString(),
    });

    updatedCount++;

    if (updateBatch.length >= batchSize) {
      runUpdates(updateBatch);
      updateBatch.length = 0;
      process.stdout.write(`\r  Updated ${updatedCount}/${mentions.length} prediction_features rows`);
    }
  }

  // Final batch
  if (updateBatch.length > 0) {
    runUpdates(updateBatch);
  }

  console.log(`\n  Updated ${updatedCount} prediction_features rows\n`);

  // Step 6: Verify prediction_features
  console.log('Step 6: Verifying prediction_features...');
  const pfStats = db.prepare(`
    SELECT
      COUNT(*) as total,
      AVG(channel_accuracy_30d) as avgAccuracy30d,
      MIN(channel_accuracy_30d) as minAccuracy30d,
      MAX(channel_accuracy_30d) as maxAccuracy30d,
      SUM(CASE WHEN channel_accuracy_30d != 0.5 THEN 1 ELSE 0 END) as nonDefaultCount
    FROM prediction_features
  `).get() as {
    total: number;
    avgAccuracy30d: number;
    minAccuracy30d: number;
    maxAccuracy30d: number;
    nonDefaultCount: number;
  };

  console.log(`  Total rows: ${pfStats.total}`);
  console.log(`  channel_accuracy_30d range: ${pfStats.minAccuracy30d?.toFixed(3)} - ${pfStats.maxAccuracy30d?.toFixed(3)}`);
  console.log(`  channel_accuracy_30d avg: ${pfStats.avgAccuracy30d?.toFixed(3)}`);
  console.log(`  Rows with non-default accuracy: ${pfStats.nonDefaultCount}\n`);

  db.close();
  console.log('=== Rebuild Complete ===');
}

main();
