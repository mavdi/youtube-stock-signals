import Database from 'better-sqlite3';
import {
  videoSchema,
  mentionSchema,
  outcomeSchema,
  channelFeaturesSchema,
  outcomeV2Schema,
} from '../lib/schema.js';
import type {
  Channel,
  Video,
  Mention,
  Price,
  Outcome,
  ChannelFeatures,
  OutcomeV2,
  OutcomeStatus,
} from '../lib/schema.js';

// Define the snake_case versions used in the database
interface ChannelRow {
  id: string;
  name: string;
  added_at: string;
  subscriber_count: number | null;
  video_count: number | null;
  description: string | null;
  metadata_updated_at: string | null;
}

interface VideoRow {
  id: string;
  channel_id: string;
  title: string;
  published_at: string;
  transcript: string | null;
  processed_at: string | null;
}

interface MentionRow {
  id: number;
  video_id: string;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  confidence: number;
  reasoning: string | null;
  extracted_at: string;
  mention_date: string | null;
  prediction: string | null;
  price_target: number | null;
  timeframe: string | null;
}

interface OutcomeRow {
  mention_id: number;
  price_at_video: number;
  price_at_check: number;
  pct_change: number;
  correct: number;
  scored_at: string;
}

interface OutcomeV2Row {
  id: number;
  mention_id: number;
  window_days: number;
  price_at_mention: number | null;
  price_at_window: number | null;
  spy_at_mention: number | null;
  spy_at_window: number | null;
  ticker_return: number | null;
  spy_return: number | null;
  excess_return: number | null;
  hit: number;
  threshold_used: number;
  status: string;
  mention_date: string;
  window_date: string;
  scored_at: string;
}

interface ChannelFeaturesRow {
  channel_id: string;
  date: string;
  accuracy_7d: number | null;
  accuracy_30d: number | null;
  accuracy_90d: number | null;
  accuracy_180d: number | null;
  videos_7d: number;
  videos_30d: number;
  mentions_per_video_7d: number | null;
  mentions_per_video_30d: number | null;
  avg_confidence_7d: number | null;
  confidence_accuracy_corr_30d: number | null;
  accuracy_stddev_30d: number | null;
  sentiment_ratio_7d: number | null;
  unique_tickers_7d: number;
  unique_tickers_30d: number;
}

interface PriceRow {
  ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adj_open: number;
  adj_high: number;
  adj_low: number;
  adj_close: number;
  adj_volume: number;
  div_cash: number;
  split_factor: number;
  fetched_at: string;
}

// Helper functions to convert between camelCase and snake_case
function channelRowToChannel(row: ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    addedAt: row.added_at,
    subscriberCount: row.subscriber_count,
    videoCount: row.video_count,
    description: row.description,
    metadataUpdatedAt: row.metadata_updated_at,
  };
}

function videoRowToVideo(row: VideoRow): Video {
  return {
    id: row.id,
    channelId: row.channel_id,
    title: row.title,
    publishedAt: row.published_at,
    transcript: row.transcript,
    processedAt: row.processed_at,
  };
}

function mentionRowToMention(row: MentionRow): Mention {
  return {
    id: row.id,
    videoId: row.video_id,
    ticker: row.ticker,
    sentiment: row.sentiment,
    confidence: row.confidence,
    reasoning: row.reasoning,
    extractedAt: row.extracted_at,
    mentionDate: row.mention_date ?? undefined,
    prediction: row.prediction,
    priceTarget: row.price_target,
    timeframe: row.timeframe,
  };
}

function outcomeRowToOutcome(row: OutcomeRow): Outcome {
  return {
    mentionId: row.mention_id,
    priceAtVideo: row.price_at_video,
    priceAtCheck: row.price_at_check,
    pctChange: row.pct_change,
    correct: row.correct === 1,
    scoredAt: row.scored_at,
  };
}

function outcomeV2RowToOutcomeV2(row: OutcomeV2Row): OutcomeV2 {
  return {
    id: row.id,
    mentionId: row.mention_id,
    windowDays: row.window_days,
    priceAtMention: row.price_at_mention,
    priceAtWindow: row.price_at_window,
    spyAtMention: row.spy_at_mention,
    spyAtWindow: row.spy_at_window,
    tickerReturn: row.ticker_return,
    spyReturn: row.spy_return,
    excessReturn: row.excess_return,
    hit: row.hit === 1,
    thresholdUsed: row.threshold_used,
    status: row.status as OutcomeStatus,
    mentionDate: row.mention_date,
    windowDate: row.window_date,
    scoredAt: row.scored_at,
  };
}

function channelFeaturesRowToChannelFeatures(
  row: ChannelFeaturesRow
): ChannelFeatures {
  return {
    channelId: row.channel_id,
    date: row.date,
    accuracy7d: row.accuracy_7d,
    accuracy30d: row.accuracy_30d,
    accuracy90d: row.accuracy_90d,
    accuracy180d: row.accuracy_180d,
    videos7d: row.videos_7d,
    videos30d: row.videos_30d,
    mentionsPerVideo7d: row.mentions_per_video_7d,
    mentionsPerVideo30d: row.mentions_per_video_30d,
    avgConfidence7d: row.avg_confidence_7d,
    confidenceAccuracyCorr30d: row.confidence_accuracy_corr_30d,
    accuracyStddev30d: row.accuracy_stddev_30d,
    sentimentRatio7d: row.sentiment_ratio_7d,
    uniqueTickers7d: row.unique_tickers_7d,
    uniqueTickers30d: row.unique_tickers_30d,
  };
}

function priceRowToPrice(row: PriceRow): Price {
  return {
    ticker: row.ticker,
    date: row.date,
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
    adjOpen: row.adj_open,
    adjHigh: row.adj_high,
    adjLow: row.adj_low,
    adjClose: row.adj_close,
    adjVolume: row.adj_volume,
    divCash: row.div_cash,
    splitFactor: row.split_factor,
    fetchedAt: row.fetched_at,
  };
}

export interface ChannelMetadataInput {
  subscriberCount: number | null;
  videoCount: number | null;
  description: string | null;
}

export interface PendingMention {
  mentionId: number;
  ticker: string;
  sentiment: 'bullish' | 'bearish';
  mentionDate: string;
  scoredWindows: number[];
}

export interface DbActivities {
  // Channel operations
  upsertChannel(channel: Channel): Promise<void>;
  getChannel(id: string): Promise<Channel | null>;
  getAllChannels(): Promise<Channel[]>;
  updateChannelMetadata(channelId: string, metadata: ChannelMetadataInput): Promise<void>;

  // Video operations
  saveVideo(video: Video): Promise<void>;
  getVideo(id: string): Promise<Video | null>;
  getLatestVideoDate(channelId: string): Promise<string | null>;
  getUnprocessedVideos(): Promise<Video[]>;
  markVideoProcessed(videoId: string, processedAt: string): Promise<void>;

  // Mention operations
  saveMention(mention: Omit<Mention, 'id'>): Promise<number>;
  saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<number[]>;
  getMentionsForVideo(videoId: string): Promise<Mention[]>;
  getMentionsByVideo(videoId: string): Promise<Mention[]>;
  getUnscoredMentions(cutoffDate: string): Promise<Mention[]>;
  getRecentMentionTickers(days: number): Promise<string[]>;
  getUnscoredMentionsOlderThan(days: number): Promise<(Mention & { videoPublishedAt: string })[]>;
  getVideoPublishDate(videoId: string): Promise<string | null>;

  // Price operations
  savePrice(price: Price): Promise<void>;
  savePrices(prices: Price[]): Promise<void>;
  getPrice(ticker: string, date: string): Promise<Price | null>;
  getClosestPrice(ticker: string, date: string, lookbackDays?: number): Promise<Price | null>;
  getLatestPriceDate(ticker: string): Promise<string | null>;
  getDistinctMentionTickers(): Promise<string[]>;

  // Outcome operations (legacy - V1)
  saveOutcome(outcome: Outcome): Promise<void>;
  getOutcome(mentionId: number): Promise<Outcome | null>;

  // OutcomeV2 operations (multi-window validation)
  saveOutcomeV2(outcome: Omit<OutcomeV2, 'id'>): Promise<number>;
  saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void>;
  getOutcomesForMention(mentionId: number): Promise<OutcomeV2[]>;
  getScoredWindowsForMention(mentionId: number): Promise<number[]>;
  getMentionsWithPendingValidation(today: string): Promise<PendingMention[]>;
  getMentionsByTicker(ticker: string): Promise<Mention[]>;

  // Channel features operations
  getMentionsWithOutcomesForChannel(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<(Mention & { correct: boolean | null })[]>;
  getVideoCountForChannel(channelId: string, startDate: string, endDate: string): Promise<number>;
  saveChannelFeatures(features: ChannelFeatures): Promise<void>;
  getChannelFeatures(
    channelId: string,
    date: string
  ): Promise<ChannelFeatures | null>;
  getLatestChannelFeatures(channelId: string): Promise<ChannelFeatures | null>;
}

export function createDbActivities(db: Database.Database): DbActivities {
  // Prepared statements for channels
  const upsertChannelStmt = db.prepare(`
    INSERT INTO channels (id, name, added_at)
    VALUES (@id, @name, @addedAt)
    ON CONFLICT(id) DO UPDATE SET
      name = @name
  `);

  const getChannelStmt = db.prepare<[string]>(`
    SELECT id, name, added_at, subscriber_count, video_count, description, metadata_updated_at FROM channels WHERE id = ?
  `);

  const getAllChannelsStmt = db.prepare(`
    SELECT id, name, added_at, subscriber_count, video_count, description, metadata_updated_at FROM channels
  `);

  const updateChannelMetadataStmt = db.prepare<[number | null, number | null, string | null, string, string]>(`
    UPDATE channels SET
      subscriber_count = ?,
      video_count = ?,
      description = ?,
      metadata_updated_at = ?
    WHERE id = ?
  `);

  // Prepared statements for videos
  const saveVideoStmt = db.prepare(`
    INSERT INTO videos (id, channel_id, title, published_at, transcript, processed_at)
    VALUES (@id, @channelId, @title, @publishedAt, @transcript, @processedAt)
    ON CONFLICT(id) DO UPDATE SET
      title = @title,
      transcript = @transcript,
      processed_at = @processedAt
  `);

  const getVideoStmt = db.prepare<[string]>(`
    SELECT id, channel_id, title, published_at, transcript, processed_at
    FROM videos WHERE id = ?
  `);

  const getLatestVideoDateStmt = db.prepare<[string]>(`
    SELECT published_at FROM videos
    WHERE channel_id = ?
    ORDER BY published_at DESC
    LIMIT 1
  `);

  const getUnprocessedVideosStmt = db.prepare(`
    SELECT id, channel_id, title, published_at, transcript, processed_at
    FROM videos
    WHERE transcript IS NOT NULL AND processed_at IS NULL
  `);

  const markVideoProcessedStmt = db.prepare<[string, string]>(`
    UPDATE videos SET processed_at = ? WHERE id = ?
  `);

  // Prepared statements for mentions
  const saveMentionStmt = db.prepare(`
    INSERT INTO mentions (video_id, ticker, sentiment, confidence, reasoning, extracted_at, mention_date, prediction, price_target, timeframe)
    VALUES (@videoId, @ticker, @sentiment, @confidence, @reasoning, @extractedAt, @mentionDate, @prediction, @priceTarget, @timeframe)
  `);

  const getMentionsForVideoStmt = db.prepare<[string]>(`
    SELECT id, video_id, ticker, sentiment, confidence, reasoning, extracted_at, mention_date, prediction, price_target, timeframe
    FROM mentions WHERE video_id = ?
  `);

  const getUnscoredMentionsStmt = db.prepare<[string]>(`
    SELECT m.id, m.video_id, m.ticker, m.sentiment, m.confidence, m.reasoning, m.extracted_at, m.mention_date, m.prediction, m.price_target, m.timeframe
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE o.mention_id IS NULL
    AND v.published_at <= ?
  `);

  const getRecentMentionTickersStmt = db.prepare<[number]>(`
    SELECT DISTINCT ticker FROM mentions
    WHERE extracted_at >= datetime('now', '-' || ? || ' days')
  `);

  const getUnscoredMentionsOlderThanStmt = db.prepare<[number]>(`
    SELECT m.*, v.published_at as video_published_at
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE o.mention_id IS NULL
      AND v.published_at < datetime('now', '-' || ? || ' days')
  `);

  const getVideoPublishDateStmt = db.prepare<[string]>(`
    SELECT published_at FROM videos WHERE id = ?
  `);

  const getMentionsByTickerStmt = db.prepare<[string]>(`
    SELECT id, video_id, ticker, sentiment, confidence, reasoning, extracted_at, mention_date, prediction, price_target, timeframe
    FROM mentions WHERE UPPER(ticker) = UPPER(?)
  `);

  // Prepared statements for prices (OHLCV)
  const savePriceStmt = db.prepare(`
    INSERT INTO prices (
      ticker, date, open, high, low, close, volume,
      adj_open, adj_high, adj_low, adj_close, adj_volume,
      div_cash, split_factor, fetched_at
    )
    VALUES (
      @ticker, @date, @open, @high, @low, @close, @volume,
      @adjOpen, @adjHigh, @adjLow, @adjClose, @adjVolume,
      @divCash, @splitFactor, @fetchedAt
    )
    ON CONFLICT(ticker, date) DO UPDATE SET
      open = @open, high = @high, low = @low, close = @close, volume = @volume,
      adj_open = @adjOpen, adj_high = @adjHigh, adj_low = @adjLow,
      adj_close = @adjClose, adj_volume = @adjVolume,
      div_cash = @divCash, split_factor = @splitFactor, fetched_at = @fetchedAt
  `);

  const getPriceStmt = db.prepare<[string, string]>(`
    SELECT ticker, date, open, high, low, close, volume,
           adj_open, adj_high, adj_low, adj_close, adj_volume,
           div_cash, split_factor, fetched_at
    FROM prices
    WHERE ticker = ? AND date = ?
  `);

  const getClosestPriceStmt = db.prepare<[string, string, string, number]>(`
    SELECT ticker, date, open, high, low, close, volume,
           adj_open, adj_high, adj_low, adj_close, adj_volume,
           div_cash, split_factor, fetched_at
    FROM prices
    WHERE ticker = ?
      AND date <= ?
      AND date >= date(?, '-' || ? || ' days')
    ORDER BY date DESC
    LIMIT 1
  `);

  const getLatestPriceDateStmt = db.prepare<[string]>(`
    SELECT MAX(date) as latest FROM prices WHERE ticker = ?
  `);

  const getDistinctMentionTickersStmt = db.prepare(`
    SELECT DISTINCT ticker FROM mentions
  `);

  // Prepared statements for OutcomeV2 (multi-window validation)
  const saveOutcomeV2Stmt = db.prepare(`
    INSERT INTO outcomes (
      mention_id, window_days,
      price_at_mention, price_at_window,
      spy_at_mention, spy_at_window,
      ticker_return, spy_return, excess_return,
      hit, threshold_used, status,
      mention_date, window_date, scored_at
    )
    VALUES (
      @mentionId, @windowDays,
      @priceAtMention, @priceAtWindow,
      @spyAtMention, @spyAtWindow,
      @tickerReturn, @spyReturn, @excessReturn,
      @hit, @thresholdUsed, @status,
      @mentionDate, @windowDate, @scoredAt
    )
    ON CONFLICT(mention_id, window_days) DO UPDATE SET
      price_at_mention = @priceAtMention,
      price_at_window = @priceAtWindow,
      spy_at_mention = @spyAtMention,
      spy_at_window = @spyAtWindow,
      ticker_return = @tickerReturn,
      spy_return = @spyReturn,
      excess_return = @excessReturn,
      hit = @hit,
      threshold_used = @thresholdUsed,
      status = @status,
      scored_at = @scoredAt
  `);

  const getOutcomesForMentionStmt = db.prepare<[number]>(`
    SELECT * FROM outcomes WHERE mention_id = ? ORDER BY window_days
  `);

  const getScoredWindowsForMentionStmt = db.prepare<[number]>(`
    SELECT window_days FROM outcomes WHERE mention_id = ?
  `);

  // Prepared statements for feature building
  const getMentionsWithOutcomesForChannelStmt = db.prepare<[string, string, string]>(`
    SELECT m.*, o.hit as correct
    FROM mentions m
    JOIN videos v ON m.video_id = v.id
    LEFT JOIN outcomes o ON m.id = o.mention_id
    WHERE v.channel_id = ?
      AND v.published_at >= ?
      AND v.published_at <= ?
  `);

  const getVideoCountForChannelStmt = db.prepare<[string, string, string]>(`
    SELECT COUNT(*) as count FROM videos
    WHERE channel_id = ?
      AND published_at >= ?
      AND published_at <= ?
  `);

  // Prepared statements for channel features
  const saveChannelFeaturesStmt = db.prepare(`
    INSERT INTO channel_features (
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d,
      videos_7d, videos_30d,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, confidence_accuracy_corr_30d, accuracy_stddev_30d,
      sentiment_ratio_7d, unique_tickers_7d, unique_tickers_30d
    )
    VALUES (
      @channelId, @date,
      @accuracy7d, @accuracy30d, @accuracy90d, @accuracy180d,
      @videos7d, @videos30d,
      @mentionsPerVideo7d, @mentionsPerVideo30d,
      @avgConfidence7d, @confidenceAccuracyCorr30d, @accuracyStddev30d,
      @sentimentRatio7d, @uniqueTickers7d, @uniqueTickers30d
    )
    ON CONFLICT(channel_id, date) DO UPDATE SET
      accuracy_7d = @accuracy7d,
      accuracy_30d = @accuracy30d,
      accuracy_90d = @accuracy90d,
      accuracy_180d = @accuracy180d,
      videos_7d = @videos7d,
      videos_30d = @videos30d,
      mentions_per_video_7d = @mentionsPerVideo7d,
      mentions_per_video_30d = @mentionsPerVideo30d,
      avg_confidence_7d = @avgConfidence7d,
      confidence_accuracy_corr_30d = @confidenceAccuracyCorr30d,
      accuracy_stddev_30d = @accuracyStddev30d,
      sentiment_ratio_7d = @sentimentRatio7d,
      unique_tickers_7d = @uniqueTickers7d,
      unique_tickers_30d = @uniqueTickers30d
  `);

  const getChannelFeaturesStmt = db.prepare<[string, string]>(`
    SELECT
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d,
      videos_7d, videos_30d,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, confidence_accuracy_corr_30d, accuracy_stddev_30d,
      sentiment_ratio_7d, unique_tickers_7d, unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ? AND date = ?
  `);

  const getLatestChannelFeaturesStmt = db.prepare<[string]>(`
    SELECT
      channel_id, date,
      accuracy_7d, accuracy_30d, accuracy_90d, accuracy_180d,
      videos_7d, videos_30d,
      mentions_per_video_7d, mentions_per_video_30d,
      avg_confidence_7d, confidence_accuracy_corr_30d, accuracy_stddev_30d,
      sentiment_ratio_7d, unique_tickers_7d, unique_tickers_30d
    FROM channel_features
    WHERE channel_id = ?
    ORDER BY date DESC
    LIMIT 1
  `);

  return {
    // Channel operations
    async upsertChannel(channel: Channel): Promise<void> {
      upsertChannelStmt.run(channel);
    },

    async getChannel(id: string): Promise<Channel | null> {
      const row = getChannelStmt.get(id) as ChannelRow | undefined;
      return row ? channelRowToChannel(row) : null;
    },

    async getAllChannels(): Promise<Channel[]> {
      const rows = getAllChannelsStmt.all() as ChannelRow[];
      return rows.map(channelRowToChannel);
    },

    async updateChannelMetadata(channelId: string, metadata: ChannelMetadataInput): Promise<void> {
      const now = new Date().toISOString();
      updateChannelMetadataStmt.run(
        metadata.subscriberCount,
        metadata.videoCount,
        metadata.description,
        now,
        channelId
      );
    },

    // Video operations
    async saveVideo(video: Video): Promise<void> {
      videoSchema.parse(video); // Validate before insert
      saveVideoStmt.run(video);
    },

    async getVideo(id: string): Promise<Video | null> {
      const row = getVideoStmt.get(id) as VideoRow | undefined;
      return row ? videoRowToVideo(row) : null;
    },

    async getLatestVideoDate(channelId: string): Promise<string | null> {
      const row = getLatestVideoDateStmt.get(channelId) as
        | { published_at: string }
        | undefined;
      return row ? row.published_at : null;
    },

    async getUnprocessedVideos(): Promise<Video[]> {
      const rows = getUnprocessedVideosStmt.all() as VideoRow[];
      return rows.map(videoRowToVideo);
    },

    async markVideoProcessed(videoId: string, processedAt: string): Promise<void> {
      markVideoProcessedStmt.run(processedAt, videoId);
    },

    // Mention operations
    async saveMention(mention: Omit<Mention, 'id'>): Promise<number> {
      // Validate before insert
      mentionSchema.omit({ id: true }).parse(mention);

      const result = saveMentionStmt.run({
        videoId: mention.videoId,
        ticker: mention.ticker.toUpperCase(),
        sentiment: mention.sentiment,
        confidence: mention.confidence,
        reasoning: mention.reasoning ?? null,
        extractedAt: mention.extractedAt,
        mentionDate: mention.mentionDate ?? null,
        prediction: mention.prediction ?? null,
        priceTarget: mention.priceTarget ?? null,
        timeframe: mention.timeframe ?? null,
      });

      return result.lastInsertRowid as number;
    },

    async saveMentions(mentions: Omit<Mention, 'id'>[]): Promise<number[]> {
      const ids: number[] = [];

      // Validate all mentions before inserting
      for (const mention of mentions) {
        mentionSchema.omit({ id: true }).parse(mention);
      }

      const insertMany = db.transaction((items: Omit<Mention, 'id'>[]) => {
        for (const mention of items) {
          const result = saveMentionStmt.run({
            videoId: mention.videoId,
            ticker: mention.ticker.toUpperCase(),
            sentiment: mention.sentiment,
            confidence: mention.confidence,
            reasoning: mention.reasoning ?? null,
            extractedAt: mention.extractedAt,
            mentionDate: mention.mentionDate ?? null,
            prediction: mention.prediction ?? null,
            priceTarget: mention.priceTarget ?? null,
            timeframe: mention.timeframe ?? null,
          });
          ids.push(result.lastInsertRowid as number);
        }
      });

      insertMany(mentions);
      return ids;
    },

    async getMentionsForVideo(videoId: string): Promise<Mention[]> {
      const rows = getMentionsForVideoStmt.all(videoId) as MentionRow[];
      return rows.map(mentionRowToMention);
    },

    async getMentionsByVideo(videoId: string): Promise<Mention[]> {
      const rows = getMentionsForVideoStmt.all(videoId) as MentionRow[];
      return rows.map(mentionRowToMention);
    },

    async getUnscoredMentions(cutoffDate: string): Promise<Mention[]> {
      const rows = getUnscoredMentionsStmt.all(cutoffDate) as MentionRow[];
      return rows.map(mentionRowToMention);
    },

    async getRecentMentionTickers(days: number): Promise<string[]> {
      const rows = getRecentMentionTickersStmt.all(days) as { ticker: string }[];
      return rows.map((r) => r.ticker);
    },

    async getUnscoredMentionsOlderThan(days: number): Promise<(Mention & { videoPublishedAt: string })[]> {
      const rows = getUnscoredMentionsOlderThanStmt.all(days) as any[];
      return rows.map((row) => ({
        ...mentionRowToMention(row),
        videoPublishedAt: row.video_published_at,
      }));
    },

    async getVideoPublishDate(videoId: string): Promise<string | null> {
      const row = getVideoPublishDateStmt.get(videoId) as { published_at: string } | undefined;
      return row?.published_at ?? null;
    },

    // Price operations
    async savePrice(price: Price): Promise<void> {
      savePriceStmt.run(price);
    },

    async savePrices(prices: Price[]): Promise<void> {
      const insertMany = db.transaction((items: Price[]) => {
        for (const price of items) {
          savePriceStmt.run(price);
        }
      });
      insertMany(prices);
    },

    async getPrice(ticker: string, date: string): Promise<Price | null> {
      const row = getPriceStmt.get(ticker, date) as PriceRow | undefined;
      return row ? priceRowToPrice(row) : null;
    },

    async getClosestPrice(ticker: string, date: string, lookbackDays: number = 5): Promise<Price | null> {
      const row = getClosestPriceStmt.get(ticker, date, date, lookbackDays) as PriceRow | undefined;
      return row ? priceRowToPrice(row) : null;
    },

    async getLatestPriceDate(ticker: string): Promise<string | null> {
      const row = getLatestPriceDateStmt.get(ticker) as { latest: string | null } | undefined;
      return row?.latest ?? null;
    },

    async getDistinctMentionTickers(): Promise<string[]> {
      const rows = getDistinctMentionTickersStmt.all() as { ticker: string }[];
      return rows.map(r => r.ticker);
    },

    // Outcome operations (legacy - uses V2 schema with window_days=14 for backward compatibility)
    async saveOutcome(outcome: Outcome): Promise<void> {
      outcomeSchema.parse(outcome); // Validate before insert
      // Convert legacy outcome to V2 format
      saveOutcomeV2Stmt.run({
        mentionId: outcome.mentionId,
        windowDays: 14, // Legacy default window
        priceAtMention: outcome.priceAtVideo,
        priceAtWindow: outcome.priceAtCheck,
        spyAtMention: null,
        spyAtWindow: null,
        tickerReturn: outcome.pctChange / 100, // Convert percentage to decimal
        spyReturn: null,
        excessReturn: null,
        hit: outcome.correct ? 1 : 0,
        thresholdUsed: 0, // Legacy had no threshold
        status: 'validated',
        mentionDate: outcome.scoredAt.split('T')[0], // Use scored date as fallback
        windowDate: outcome.scoredAt.split('T')[0],
        scoredAt: outcome.scoredAt,
      });
    },

    async getOutcome(mentionId: number): Promise<Outcome | null> {
      // Get the first outcome (legacy) for backward compatibility
      const rows = getOutcomesForMentionStmt.all(mentionId) as OutcomeV2Row[];
      if (rows.length === 0) return null;
      const row = rows[0];
      // Convert V2 format back to legacy format
      return {
        mentionId: row.mention_id,
        priceAtVideo: row.price_at_mention ?? 0,
        priceAtCheck: row.price_at_window ?? 0,
        pctChange: (row.ticker_return ?? 0) * 100, // Convert decimal to percentage
        correct: row.hit === 1,
        scoredAt: row.scored_at,
      };
    },

    // OutcomeV2 operations (multi-window validation)
    async saveOutcomeV2(outcome: Omit<OutcomeV2, 'id'>): Promise<number> {
      outcomeV2Schema.omit({ id: true }).parse(outcome); // Validate before insert
      const result = saveOutcomeV2Stmt.run({
        mentionId: outcome.mentionId,
        windowDays: outcome.windowDays,
        priceAtMention: outcome.priceAtMention,
        priceAtWindow: outcome.priceAtWindow,
        spyAtMention: outcome.spyAtMention,
        spyAtWindow: outcome.spyAtWindow,
        tickerReturn: outcome.tickerReturn,
        spyReturn: outcome.spyReturn,
        excessReturn: outcome.excessReturn,
        hit: outcome.hit ? 1 : 0,
        thresholdUsed: outcome.thresholdUsed,
        status: outcome.status,
        mentionDate: outcome.mentionDate,
        windowDate: outcome.windowDate,
        scoredAt: outcome.scoredAt,
      });
      return result.lastInsertRowid as number;
    },

    async saveOutcomesV2(outcomes: Omit<OutcomeV2, 'id'>[]): Promise<void> {
      const insertMany = db.transaction((items: Omit<OutcomeV2, 'id'>[]) => {
        for (const outcome of items) {
          outcomeV2Schema.omit({ id: true }).parse(outcome); // Validate before insert
          saveOutcomeV2Stmt.run({
            mentionId: outcome.mentionId,
            windowDays: outcome.windowDays,
            priceAtMention: outcome.priceAtMention,
            priceAtWindow: outcome.priceAtWindow,
            spyAtMention: outcome.spyAtMention,
            spyAtWindow: outcome.spyAtWindow,
            tickerReturn: outcome.tickerReturn,
            spyReturn: outcome.spyReturn,
            excessReturn: outcome.excessReturn,
            hit: outcome.hit ? 1 : 0,
            thresholdUsed: outcome.thresholdUsed,
            status: outcome.status,
            mentionDate: outcome.mentionDate,
            windowDate: outcome.windowDate,
            scoredAt: outcome.scoredAt,
          });
        }
      });
      insertMany(outcomes);
    },

    async getOutcomesForMention(mentionId: number): Promise<OutcomeV2[]> {
      const rows = getOutcomesForMentionStmt.all(mentionId) as OutcomeV2Row[];
      return rows.map(outcomeV2RowToOutcomeV2);
    },

    async getScoredWindowsForMention(mentionId: number): Promise<number[]> {
      const rows = getScoredWindowsForMentionStmt.all(mentionId) as { window_days: number }[];
      return rows.map(r => r.window_days);
    },

    async getMentionsWithPendingValidation(today: string): Promise<PendingMention[]> {
      const VALIDATION_WINDOWS = [7, 30, 90, 180];

      // Get all mentions with their scored windows
      const rows = db.prepare(`
        SELECT
          m.id as mention_id,
          m.ticker,
          m.sentiment,
          m.mention_date,
          GROUP_CONCAT(o.window_days) as scored_windows
        FROM mentions m
        LEFT JOIN outcomes o ON m.id = o.mention_id
        WHERE m.mention_date IS NOT NULL
        GROUP BY m.id
      `).all() as {
        mention_id: number;
        ticker: string;
        sentiment: 'bullish' | 'bearish';
        mention_date: string;
        scored_windows: string | null;
      }[];

      const pending: PendingMention[] = [];
      const todayDate = new Date(today);

      for (const row of rows) {
        const mentionDate = new Date(row.mention_date);
        const daysSince = Math.floor(
          (todayDate.getTime() - mentionDate.getTime()) / (1000 * 60 * 60 * 24)
        );

        const scoredWindows: number[] = row.scored_windows
          ? row.scored_windows.split(',').map(Number)
          : [];

        // Which windows are mature?
        const matureWindows = VALIDATION_WINDOWS.filter(w => daysSince >= w);

        // Are any mature windows unscored?
        const unscoredMature = matureWindows.filter(w => !scoredWindows.includes(w));

        if (unscoredMature.length > 0) {
          pending.push({
            mentionId: row.mention_id,
            ticker: row.ticker,
            sentiment: row.sentiment,
            mentionDate: row.mention_date,
            scoredWindows,
          });
        }
      }

      return pending;
    },

    async getMentionsByTicker(ticker: string): Promise<Mention[]> {
      const rows = getMentionsByTickerStmt.all(ticker) as MentionRow[];
      return rows.map(mentionRowToMention);
    },

    // Channel features operations
    async getMentionsWithOutcomesForChannel(
      channelId: string,
      startDate: string,
      endDate: string
    ): Promise<(Mention & { correct: boolean | null })[]> {
      const rows = getMentionsWithOutcomesForChannelStmt.all(channelId, startDate, endDate) as (MentionRow & { correct: number | null })[];
      return rows.map((row) => ({
        ...mentionRowToMention(row),
        correct: row.correct === null ? null : row.correct === 1,
      }));
    },

    async getVideoCountForChannel(channelId: string, startDate: string, endDate: string): Promise<number> {
      const row = getVideoCountForChannelStmt.get(channelId, startDate, endDate) as { count: number } | undefined;
      return row?.count ?? 0;
    },

    async saveChannelFeatures(features: ChannelFeatures): Promise<void> {
      channelFeaturesSchema.parse(features); // Validate before insert
      saveChannelFeaturesStmt.run(features);
    },

    async getChannelFeatures(
      channelId: string,
      date: string
    ): Promise<ChannelFeatures | null> {
      const row = getChannelFeaturesStmt.get(channelId, date) as
        | ChannelFeaturesRow
        | undefined;
      return row ? channelFeaturesRowToChannelFeatures(row) : null;
    },

    async getLatestChannelFeatures(
      channelId: string
    ): Promise<ChannelFeatures | null> {
      const row = getLatestChannelFeaturesStmt.get(channelId) as
        | ChannelFeaturesRow
        | undefined;
      return row ? channelFeaturesRowToChannelFeatures(row) : null;
    },
  };
}
