import { exec } from 'child_process';
import { promisify } from 'util';
import { readFile, unlink, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { YouTubeVideo } from '../lib/youtube-types.js';

const execAsync = promisify(exec);

/**
 * Regular expression for validating YouTube IDs
 * YouTube IDs can only contain alphanumeric characters, underscores, and hyphens
 */
const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Validates a YouTube ID to prevent command injection
 * @throws {Error} if the ID contains invalid characters
 */
function validateYouTubeId(id: string, type: 'channel' | 'video'): void {
  if (!YOUTUBE_ID_REGEX.test(id)) {
    throw new Error(`Invalid YouTube ${type} ID: ${id}`);
  }
}

/**
 * Channel metadata interface
 */
export interface ChannelMetadata {
  subscriberCount: number | null;
  videoCount: number | null;
  description: string | null;
}

/**
 * Converts yt-dlp upload_date format (YYYYMMDD) to ISO 8601
 * Returns current date if upload_date is not available (common with --flat-playlist)
 */
function parseUploadDate(uploadDate: string | undefined): string {
  if (!uploadDate) {
    // Flat playlist mode doesn't always return upload_date
    return new Date().toISOString();
  }
  const year = uploadDate.substring(0, 4);
  const month = uploadDate.substring(4, 6);
  const day = uploadDate.substring(6, 8);
  return new Date(`${year}-${month}-${day}T00:00:00.000Z`).toISOString();
}

/**
 * Converts ISO date format (YYYY-MM-DD) to yt-dlp format (YYYYMMDD)
 */
function formatDateForYtDlp(isoDate: string): string {
  // Convert "2024-01-15" to "20240115"
  return isoDate.replace(/-/g, '');
}

/**
 * Cleans VTT format transcript text by removing timestamps and formatting
 */
function cleanVttTranscript(vtt: string): string {
  // Remove WEBVTT header and metadata lines
  let cleaned = vtt.replace(/^WEBVTT[\s\S]*?\n\n/, '');
  cleaned = cleaned.replace(/^Kind:.*\n/gm, '');
  cleaned = cleaned.replace(/^Language:.*\n/gm, '');

  // Remove timestamp lines with any trailing attributes (align:start position:0% etc)
  cleaned = cleaned.replace(/^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}.*\n/gm, '');

  // Remove cue identifiers (numbers on their own line)
  cleaned = cleaned.replace(/^\d+\s*\n/gm, '');

  // Remove VTT inline tags like <00:00:00.400><c> text</c>
  cleaned = cleaned.replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '');
  cleaned = cleaned.replace(/<\/?c>/g, '');
  cleaned = cleaned.replace(/<[^>]+>/g, '');

  // Remove duplicate consecutive lines (VTT often has repeated text)
  const lines = cleaned.split('\n');
  const deduped: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && deduped[deduped.length - 1]?.trim() !== trimmed) {
      deduped.push(trimmed);
    }
  }
  cleaned = deduped.join(' ');

  // Collapse multiple spaces
  cleaned = cleaned.replace(/\s+/g, ' ');

  return cleaned.trim();
}

/**
 * Lists recent videos from a YouTube channel using yt-dlp
 * Uses --skip-download to get full metadata (including upload_date) without downloading videos
 */
export async function listChannelVideos(
  channelId: string,
  maxVideos: number
): Promise<YouTubeVideo[]> {
  validateYouTubeId(channelId, 'channel');
  const url = `https://www.youtube.com/channel/${channelId}/videos`;

  // Use --skip-download with --dump-json to get full metadata including upload_date
  // --flat-playlist is faster but doesn't return upload_date
  const cmd = `yt-dlp --skip-download --dump-json --playlist-end ${maxVideos} --no-warnings "${url}"`;

  try {
    const { stdout } = await execAsync(cmd, { maxBuffer: 50 * 1024 * 1024 });

    // yt-dlp outputs one JSON object per line
    const trimmed = stdout.trim();
    if (!trimmed) {
      return [];
    }

    let rawData: any[];

    if (trimmed.startsWith('[')) {
      // Single JSON array (test mock format)
      rawData = JSON.parse(trimmed);
    } else {
      // yt-dlp outputs one JSON object per line
      const lines = trimmed.split('\n').filter(line => line.length > 0);
      rawData = lines.map(line => JSON.parse(line));
    }

    const videos: YouTubeVideo[] = rawData.map(data => ({
      id: data.id,
      title: data.title,
      channelId: data.channel_id || channelId,
      publishedAt: parseUploadDate(data.upload_date),
      duration: data.duration,
    }));

    return videos.slice(0, maxVideos);
  } catch (error) {
    throw error;
  }
}

/**
 * Lists videos from a YouTube channel within a specific date range using yt-dlp
 * Uses --skip-download to get full metadata including upload_date
 * Date filtering is done in code since --dateafter/--datebefore don't work with --skip-download
 */
export async function listChannelVideosInRange(
  channelId: string,
  startDate: string,
  endDate: string,
  maxVideos: number
): Promise<YouTubeVideo[]> {
  validateYouTubeId(channelId, 'channel');

  // Fetch more videos to account for date filtering (3x the requested amount)
  const fetchLimit = maxVideos * 3;
  const url = `https://www.youtube.com/channel/${channelId}/videos`;
  const cmd = `yt-dlp --skip-download --dump-json --playlist-end ${fetchLimit} --no-warnings "${url}"`;

  const { stdout } = await execAsync(cmd, { maxBuffer: 50 * 1024 * 1024 });

  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }

  // Parse start/end dates for comparison
  const startYYYYMMDD = formatDateForYtDlp(startDate);
  const endYYYYMMDD = formatDateForYtDlp(endDate);

  let rawData: any[];
  if (trimmed.startsWith('[')) {
    rawData = JSON.parse(trimmed);
  } else {
    const lines = trimmed.split('\n').filter(line => line.length > 0);
    rawData = lines.map(line => JSON.parse(line));
  }

  const videos: YouTubeVideo[] = [];

  for (const data of rawData) {
    // Skip if no upload_date (shouldn't happen with --skip-download)
    if (!data.upload_date) continue;

    // Filter by date range (upload_date is YYYYMMDD format)
    if (data.upload_date < startYYYYMMDD || data.upload_date > endYYYYMMDD) {
      continue;
    }

    videos.push({
      id: data.id,
      title: data.title,
      channelId: data.channel_id || channelId,
      publishedAt: parseUploadDate(data.upload_date),
      duration: data.duration,
    });

    if (videos.length >= maxVideos) break;
  }

  return videos;
}

/**
 * Fetches transcript for a YouTube video using yt-dlp
 * Downloads subtitles to a temp file, reads and cleans the content
 */
export async function getVideoTranscript(videoId: string): Promise<{
  videoId: string;
  text: string | null;
}> {
  validateYouTubeId(videoId, 'video');
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const tempDir = tmpdir();
  const outputTemplate = join(tempDir, `transcript_${videoId}_${Date.now()}`);

  try {
    // Download subtitles to temp file
    const cmd = `yt-dlp --write-auto-sub --sub-lang en --skip-download --no-warnings -o "${outputTemplate}" "${url}"`;
    await execAsync(cmd, { timeout: 120000 });

    // Find the downloaded subtitle file (could be .en.vtt or .en.ttml etc)
    const files = await readdir(tempDir);
    const subtitleFile = files.find(f => f.startsWith(`transcript_${videoId}_`) && (f.endsWith('.vtt') || f.endsWith('.ttml')));

    if (!subtitleFile) {
      return { videoId, text: null };
    }

    const subtitlePath = join(tempDir, subtitleFile);
    const rawContent = await readFile(subtitlePath, 'utf-8');

    // Clean up temp file
    try {
      await unlink(subtitlePath);
    } catch {
      // Ignore cleanup errors
    }

    // Clean and return the transcript
    const text = cleanVttTranscript(rawContent);
    return {
      videoId,
      text: text.length > 0 ? text : null,
    };
  } catch (error) {
    // If no transcript available, return null text instead of throwing
    return {
      videoId,
      text: null,
    };
  }
}

/**
 * Fetch channel metadata using yt-dlp.
 * Returns subscriber count, video count, and description for a YouTube channel.
 */
export async function fetchChannelMetadata(channelId: string): Promise<ChannelMetadata> {
  validateYouTubeId(channelId, 'channel');

  try {
    // Get subscriber count and description from channel metadata
    const metadataCmd = `yt-dlp -j --flat-playlist --playlist-items 1:1 --no-warnings "https://www.youtube.com/channel/${channelId}"`;
    const { stdout: metadataJson } = await execAsync(metadataCmd, { maxBuffer: 10 * 1024 * 1024 });

    const metadata = JSON.parse(metadataJson.trim());
    const subscriberCount = metadata.channel_follower_count ?? null;
    const description = metadata.description ?? null;

    // Get video count by fetching all video IDs
    const videoCountCmd = `yt-dlp --flat-playlist --print id --no-warnings "https://www.youtube.com/channel/${channelId}/videos"`;
    const { stdout: videoIds } = await execAsync(videoCountCmd, { maxBuffer: 10 * 1024 * 1024 });

    const videoCount = videoIds.trim().split('\n').filter(Boolean).length;

    return { subscriberCount, videoCount, description };
  } catch (error) {
    // Return null values for unavailable/private channels
    return { subscriberCount: null, videoCount: null, description: null };
  }
}

import { loadChannels, type ChannelConfig } from '../config/channels.js';

export async function loadChannelConfig(path: string): Promise<ChannelConfig[]> {
  return loadChannels(path);
}
