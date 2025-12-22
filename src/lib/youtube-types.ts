export interface YouTubeVideo {
  id: string;
  title: string;
  channelId: string;
  publishedAt: string; // ISO 8601
  duration: number; // seconds
}

export interface YouTubeTranscript {
  videoId: string;
  text: string;
  language: string;
}

export interface ChannelScrapeResult {
  channelId: string;
  videos: YouTubeVideo[];
  newVideosCount: number;
}

export interface VideoProcessResult {
  videoId: string;
  success: boolean;
  error?: string;
  hasTranscript: boolean;
}
