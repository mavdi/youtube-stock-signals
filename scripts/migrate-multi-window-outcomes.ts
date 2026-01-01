/**
 * Migration script: Re-score all mentions for multi-window outcomes
 *
 * This script:
 * 1. Clears existing outcomes (they used legacy 14-day only scoring)
 * 2. Re-scores all mentions for VALIDATION_WINDOWS [7, 14, 30, 90, 180]
 * 3. Rebuilds prediction_features with correct hit_* columns
 *
 * Run with: npx tsx scripts/migrate-multi-window-outcomes.ts
 */

import Database from 'better-sqlite3';
import { VALIDATION_WINDOWS } from '../src/lib/schema.js';
import { calculateOutcome } from '../src/lib/validation.js';
import { addDays } from '../src/lib/scoring.js';

const DB_PATH = process.env.ALPHA_DB_PATH || './data/alpha.db';

interface MentionRow {
  id: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  mention_date: string;
  video_id: string;
}

interface PriceRow {
  close: number;
}

function main() {
  console.log('=== Multi-Window Outcomes Migration ===\n');
  console.log(`Database: ${DB_PATH}`);
  console.log(`Windows: ${VALIDATION_WINDOWS.join(', ')} days\n`);

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');

  // Ensure hit_14d column exists (migration)
  const pfColumns = db.prepare(`PRAGMA table_info(prediction_features)`).all() as { name: string }[];
  const pfColumnNames = pfColumns.map(c => c.name);
  if (!pfColumnNames.includes('hit_14d')) {
    console.log('Adding hit_14d column to prediction_features...');
    db.exec(`ALTER TABLE prediction_features ADD COLUMN hit_14d INTEGER`);
    console.log('Done.\n');
  }

  // Get counts before
  const mentionCount = (db.prepare('SELECT COUNT(*) as count FROM mentions').get() as { count: number }).count;
  const existingOutcomes = (db.prepare('SELECT COUNT(*) as count FROM outcomes').get() as { count: number }).count;

  console.log(`Mentions to process: ${mentionCount}`);
  console.log(`Existing outcomes to clear: ${existingOutcomes}\n`);

  // Step 1: Clear existing outcomes
  console.log('Step 1: Clearing existing outcomes...');
  db.prepare('DELETE FROM outcomes').run();
  console.log('Done.\n');

  // Step 2: Get all mentions
  console.log('Step 2: Fetching all mentions...');
  const mentions = db.prepare(`
    SELECT m.id, m.ticker, m.sentiment, m.mention_date, m.video_id
    FROM mentions m
    WHERE m.mention_date IS NOT NULL
    ORDER BY m.mention_date
  `).all() as MentionRow[];
  console.log(`Found ${mentions.length} mentions with dates.\n`);

  // Prepare statements
  const getPriceStmt = db.prepare(`
    SELECT close FROM prices
    WHERE ticker = ? AND date <= ?
    ORDER BY date DESC LIMIT 1
  `);

  const getSpyPriceStmt = db.prepare(`
    SELECT close FROM prices
    WHERE ticker = 'SPY' AND date <= ?
    ORDER BY date DESC LIMIT 1
  `);

  const insertOutcomeStmt = db.prepare(`
    INSERT INTO outcomes (
      mention_id, window_days, price_at_mention, price_at_window,
      spy_at_mention, spy_at_window, ticker_return, spy_return,
      excess_return, hit, threshold_used, status, mention_date,
      window_date, scored_at
    ) VALUES (
      @mentionId, @windowDays, @priceAtMention, @priceAtWindow,
      @spyAtMention, @spyAtWindow, @tickerReturn, @spyReturn,
      @excessReturn, @hit, @thresholdUsed, @status, @mentionDate,
      @windowDate, @scoredAt
    )
  `);

  // Step 3: Score all mentions for all windows
  console.log('Step 3: Scoring mentions for all windows...');

  let totalOutcomes = 0;
  let skippedNoPrice = 0;
  let skippedNoSpyPrice = 0;
  let processedMentions = 0;

  const insertMany = db.transaction((outcomes: any[]) => {
    for (const outcome of outcomes) {
      insertOutcomeStmt.run(outcome);
    }
  });

  const batchSize = 100;
  let batch: any[] = [];

  for (const mention of mentions) {
    // Get price at mention date
    const priceAtMention = getPriceStmt.get(mention.ticker, mention.mention_date) as PriceRow | undefined;
    const spyAtMention = getSpyPriceStmt.get(mention.mention_date) as PriceRow | undefined;

    if (!priceAtMention) {
      skippedNoPrice++;
      continue;
    }
    if (!spyAtMention) {
      skippedNoSpyPrice++;
      continue;
    }

    // Score for each window
    for (const windowDays of VALIDATION_WINDOWS) {
      const windowDate = addDays(mention.mention_date + 'T12:00:00Z', windowDays);

      const priceAtWindow = getPriceStmt.get(mention.ticker, windowDate) as PriceRow | undefined;
      const spyAtWindow = getSpyPriceStmt.get(windowDate) as PriceRow | undefined;

      if (!priceAtWindow || !spyAtWindow) {
        continue; // Skip this window if missing prices
      }

      const result = calculateOutcome(
        mention.sentiment,
        priceAtMention.close,
        priceAtWindow.close,
        spyAtMention.close,
        spyAtWindow.close,
        windowDays,
        null // Use baseline volatility
      );

      batch.push({
        mentionId: mention.id,
        windowDays,
        priceAtMention: priceAtMention.close,
        priceAtWindow: priceAtWindow.close,
        spyAtMention: spyAtMention.close,
        spyAtWindow: spyAtWindow.close,
        tickerReturn: result.tickerReturn,
        spyReturn: result.spyReturn,
        excessReturn: result.excessReturn,
        hit: result.hit ? 1 : 0,
        thresholdUsed: result.thresholdUsed,
        status: 'validated',
        mentionDate: mention.mention_date,
        windowDate,
        scoredAt: new Date().toISOString(),
      });

      totalOutcomes++;
    }

    processedMentions++;

    // Commit batch
    if (batch.length >= batchSize) {
      insertMany(batch);
      batch = [];
      process.stdout.write(`\r  Processed ${processedMentions}/${mentions.length} mentions, ${totalOutcomes} outcomes`);
    }
  }

  // Final batch
  if (batch.length > 0) {
    insertMany(batch);
  }

  console.log(`\n  Processed ${processedMentions}/${mentions.length} mentions`);
  console.log(`  Created ${totalOutcomes} outcomes`);
  console.log(`  Skipped ${skippedNoPrice} mentions (no ticker price)`);
  console.log(`  Skipped ${skippedNoSpyPrice} mentions (no SPY price)\n`);

  // Step 4: Verify outcomes by window
  console.log('Step 4: Verifying outcomes distribution...');
  const windowCounts = db.prepare(`
    SELECT window_days, COUNT(*) as count, SUM(hit) as hits
    FROM outcomes
    GROUP BY window_days
    ORDER BY window_days
  `).all() as { window_days: number; count: number; hits: number }[];

  console.log('  Window | Count | Hits | Hit Rate');
  console.log('  -------|-------|------|----------');
  for (const row of windowCounts) {
    const hitRate = row.count > 0 ? ((row.hits / row.count) * 100).toFixed(1) : '0.0';
    console.log(`  ${String(row.window_days).padStart(5)}d | ${String(row.count).padStart(5)} | ${String(row.hits).padStart(4)} | ${hitRate}%`);
  }
  console.log();

  // Step 5: Rebuild prediction_features
  console.log('Step 5: Rebuilding prediction_features hit columns...');

  // Clear existing prediction_features (we'll rebuild)
  const existingFeatures = (db.prepare('SELECT COUNT(*) as count FROM prediction_features').get() as { count: number }).count;
  console.log(`  Existing prediction_features rows: ${existingFeatures}`);

  // Update hit columns from outcomes
  const updateHitsStmt = db.prepare(`
    UPDATE prediction_features
    SET
      hit_7d = (SELECT hit FROM outcomes WHERE mention_id = prediction_features.mention_id AND window_days = 7),
      hit_14d = (SELECT hit FROM outcomes WHERE mention_id = prediction_features.mention_id AND window_days = 14),
      hit_30d = (SELECT hit FROM outcomes WHERE mention_id = prediction_features.mention_id AND window_days = 30),
      hit_90d = (SELECT hit FROM outcomes WHERE mention_id = prediction_features.mention_id AND window_days = 90),
      hit_180d = (SELECT hit FROM outcomes WHERE mention_id = prediction_features.mention_id AND window_days = 180)
  `);

  const updateResult = updateHitsStmt.run();
  console.log(`  Updated ${updateResult.changes} prediction_features rows\n`);

  // Step 6: Verify prediction_features
  console.log('Step 6: Verifying prediction_features hit columns...');
  const hitCounts = db.prepare(`
    SELECT
      SUM(CASE WHEN hit_7d IS NOT NULL THEN 1 ELSE 0 END) as hit_7d,
      SUM(CASE WHEN hit_14d IS NOT NULL THEN 1 ELSE 0 END) as hit_14d,
      SUM(CASE WHEN hit_30d IS NOT NULL THEN 1 ELSE 0 END) as hit_30d,
      SUM(CASE WHEN hit_90d IS NOT NULL THEN 1 ELSE 0 END) as hit_90d,
      SUM(CASE WHEN hit_180d IS NOT NULL THEN 1 ELSE 0 END) as hit_180d,
      COUNT(*) as total
    FROM prediction_features
  `).get() as any;

  console.log(`  Total rows: ${hitCounts.total}`);
  console.log(`  hit_7d populated: ${hitCounts.hit_7d}`);
  console.log(`  hit_14d populated: ${hitCounts.hit_14d}`);
  console.log(`  hit_30d populated: ${hitCounts.hit_30d}`);
  console.log(`  hit_90d populated: ${hitCounts.hit_90d}`);
  console.log(`  hit_180d populated: ${hitCounts.hit_180d}`);
  console.log();

  db.close();
  console.log('=== Migration Complete ===');
}

main();
