import { z } from 'zod';

// Channel schema
export const channelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  addedAt: z.string().datetime(),
  subscriberCount: z.number().nullable().optional(),
  videoCount: z.number().nullable().optional(),
  description: z.string().nullable().optional(),
  metadataUpdatedAt: z.string().datetime().nullable().optional(),
});
export type Channel = z.infer<typeof channelSchema>;

// Video schema
export const videoSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  title: z.string().min(1),
  publishedAt: z.string().datetime(),
  transcript: z.string().nullable(),
  processedAt: z.string().datetime().nullable(),
});
export type Video = z.infer<typeof videoSchema>;

// Mention schema
export const mentionSchema = z.object({
  id: z.number().optional(), // auto-increment, optional on insert
  videoId: z.string().min(1),
  ticker: z.string().min(1).toUpperCase(),
  sentiment: z.enum(['bullish', 'bearish']),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().nullable().optional(),
  extractedAt: z.string().datetime(),
  mentionDate: z.string().optional(), // YYYY-MM-DD
  prediction: z.string().nullable().optional(),
  priceTarget: z.number().nullable().optional(),
  timeframe: z.string().nullable().optional(),
});
export type Mention = z.infer<typeof mentionSchema>;

// Price schema - Full OHLCV
export const priceSchema = z.object({
  ticker: z.string().min(1).toUpperCase(),
  date: z.string(), // YYYY-MM-DD
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number().int(),
  adjOpen: z.number(),
  adjHigh: z.number(),
  adjLow: z.number(),
  adjClose: z.number(),
  adjVolume: z.number().int(),
  divCash: z.number().default(0),
  splitFactor: z.number().default(1),
  fetchedAt: z.string().datetime(),
});
export type Price = z.infer<typeof priceSchema>;

// Outcome schema
export const outcomeSchema = z.object({
  mentionId: z.number(),
  priceAtVideo: z.number(),
  priceAtCheck: z.number(),
  pctChange: z.number(),
  correct: z.boolean(),
  scoredAt: z.string().datetime(),
});
export type Outcome = z.infer<typeof outcomeSchema>;

// Validation windows (includes 14-day for backward compatibility)
export const VALIDATION_WINDOWS = [7, 14, 30, 90, 180] as const;
export type ValidationWindow = (typeof VALIDATION_WINDOWS)[number];

// Outcome status
export type OutcomeStatus = 'validated' | 'delisted' | 'acquired' | 'missing_price';

// New multi-window outcome schema
export const outcomeV2Schema = z.object({
  id: z.number().optional(),
  mentionId: z.number(),
  windowDays: z.number(),

  // Prices (nullable for delisted/missing)
  priceAtMention: z.number().nullable(),
  priceAtWindow: z.number().nullable(),
  spyAtMention: z.number().nullable(),
  spyAtWindow: z.number().nullable(),

  // Returns (as decimals, e.g., 0.05 = 5%)
  tickerReturn: z.number().nullable(),
  spyReturn: z.number().nullable(),
  excessReturn: z.number().nullable(),

  // Hit determination
  hit: z.boolean(),
  thresholdUsed: z.number(),

  // Status
  status: z.enum(['validated', 'delisted', 'acquired', 'missing_price']),

  // Dates
  mentionDate: z.string(),
  windowDate: z.string(),
  scoredAt: z.string().datetime(),
});

export type OutcomeV2 = z.infer<typeof outcomeV2Schema>;

// Channel features schema
export const channelFeaturesSchema = z.object({
  channelId: z.string().min(1),
  date: z.string(), // YYYY-MM-DD
  accuracy7d: z.number().nullable(),
  accuracy30d: z.number().nullable(),
  accuracy90d: z.number().nullable(),
  accuracy180d: z.number().nullable(),
  videos7d: z.number(),
  videos30d: z.number(),
  mentionsPerVideo7d: z.number().nullable(),
  mentionsPerVideo30d: z.number().nullable(),
  avgConfidence7d: z.number().nullable(),
  confidenceAccuracyCorr30d: z.number().nullable(),
  accuracyStddev30d: z.number().nullable(),
  sentimentRatio7d: z.number().nullable(),
  uniqueTickers7d: z.number(),
  uniqueTickers30d: z.number(),
});
export type ChannelFeatures = z.infer<typeof channelFeaturesSchema>;

// LLM extraction output schema
// Note: LLM may return explicit null for optional fields, so we use .nullable().optional()
export const extractionResultSchema = z.array(
  z.object({
    ticker: z.string().min(1).toUpperCase(),
    sentiment: z.enum(['bullish', 'bearish']),
    confidence: z.number().min(0).max(1),
    reasoning: z.string().nullable().optional(),
    prediction: z.string().nullable().optional(),
    priceTarget: z.number().nullable().optional(),
    timeframe: z.string().nullable().optional(),
  })
);
export type ExtractionResult = z.infer<typeof extractionResultSchema>;
export type ExtractedMention = ExtractionResult[number];
