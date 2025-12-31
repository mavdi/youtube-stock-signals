// scripts/graph/activities/index.ts

import { Decision } from 'temporalio-graphs';

/**
 * Mock activity class with @Decision decorators for graph building.
 * Covers all activities used across the 17 workflows.
 */
export class MockActivities {
  // ========== YouTube Activities ==========
  async listChannelVideos(channelId: string): Promise<{ videos: unknown[] }> {
    return { videos: [] };
  }

  async listChannelVideosInRange(
    channelId: string,
    startDate: string,
    endDate: string
  ): Promise<{ videos: unknown[] }> {
    return { videos: [] };
  }

  async getVideoTranscript(videoId: string): Promise<string | null> {
    return null;
  }

  async loadChannelConfig(): Promise<{ channels: unknown[] }> {
    return { channels: [] };
  }

  async fetchChannelMetadata(channelId: string): Promise<unknown> {
    return {};
  }

  async updateChannelMetadata(channelId: string, metadata: unknown): Promise<void> {}

  // ========== Database Activities ==========
  async getVideo(videoId: string): Promise<unknown | null> {
    return null;
  }

  async saveVideo(video: unknown): Promise<void> {}

  async upsertChannel(channel: unknown): Promise<void> {}

  async getLatestVideoDate(channelId: string): Promise<Date | null> {
    return null;
  }

  async getAllChannels(): Promise<unknown[]> {
    return [];
  }

  async saveMentions(mentions: unknown[]): Promise<void> {}

  async getMentionsWithOutcomesForChannel(
    channelId: string,
    windowDays: number
  ): Promise<unknown[]> {
    return [];
  }

  async getVideoCountForChannel(channelId: string, windowDays: number): Promise<number> {
    return 0;
  }

  async saveChannelFeatures(features: unknown): Promise<void> {}

  async getRecentMentionTickers(): Promise<string[]> {
    return [];
  }

  async getDistinctMentionTickers(): Promise<string[]> {
    return [];
  }

  async savePrices(prices: unknown[]): Promise<void> {}

  async getPrice(ticker: string, date: string): Promise<number | null> {
    return null;
  }

  async getClosestPrice(ticker: string, date: string): Promise<number | null> {
    return null;
  }

  async saveOutcome(outcome: unknown): Promise<void> {}

  async saveOutcomesV2(outcomes: unknown[]): Promise<void> {}

  async getMentionsWithPendingValidation(date: string): Promise<unknown[]> {
    return [];
  }

  async getScoredWindowsForMention(mentionId: string): Promise<number[]> {
    return [];
  }

  async getActiveTickers(date: string): Promise<string[]> {
    return [];
  }

  async calculateChannelFeatures(channelId: string, date: string): Promise<unknown> {
    return {};
  }

  async calculateTickerAggregation(ticker: string, date: string): Promise<unknown> {
    return {};
  }

  async saveTickerAggregation(aggregation: unknown): Promise<void> {}

  async getMentionsForFeatureBuild(date: string): Promise<unknown[]> {
    return [];
  }

  async buildPredictionFeatures(mention: unknown): Promise<unknown> {
    return {};
  }

  async savePredictionFeatures(features: unknown): Promise<void> {}

  // ========== Price Activities ==========
  async fetchPriceRange(
    ticker: string,
    startDate: string,
    endDate: string
  ): Promise<unknown[]> {
    return [];
  }

  async fetchDailyPrices(tickers: string[], date: string): Promise<unknown[]> {
    return [];
  }

  async backfillPricesForTicker(ticker: string): Promise<void> {}

  // ========== Ticker Activities ==========
  async fetchTiingoSupportedTickers(): Promise<unknown[]> {
    return [];
  }

  async upsertValidTickers(tickers: unknown[]): Promise<void> {}

  async normalizeTicker(ticker: string): Promise<string> {
    return ticker;
  }

  // ========== LLM Activities ==========
  async extractMentionsFromTranscript(transcript: string): Promise<unknown[]> {
    return [];
  }

  // ========== Decision Point Activities ==========

  @Decision({ positiveLabel: 'weekday', negativeLabel: 'weekend' })
  async isWeekday(date: string): Promise<boolean> {
    const d = new Date(date);
    return d.getDay() !== 0 && d.getDay() !== 6;
  }

  @Decision({ positiveLabel: 'has transcript', negativeLabel: 'no transcript' })
  async hasTranscript(videoId: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'already processed', negativeLabel: 'needs processing' })
  async isVideoProcessed(videoId: string): Promise<boolean> {
    return false;
  }

  @Decision({ positiveLabel: 'has videos', negativeLabel: 'no videos' })
  async hasNewVideos(channelId: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'has prices', negativeLabel: 'missing prices' })
  async hasPriceData(ticker: string, date: string): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'has tickers', negativeLabel: 'no tickers' })
  async hasActiveTickers(): Promise<boolean> {
    return true;
  }

  @Decision({ positiveLabel: 'trigger extraction', negativeLabel: 'skip extraction' })
  async shouldTriggerExtraction(triggerFlag: boolean): Promise<boolean> {
    return triggerFlag;
  }
}
