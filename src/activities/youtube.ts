import { exec } from 'child_process';
import { promisify } from 'util';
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
  // Remove WEBVTT header
  let cleaned = vtt.replace(/^WEBVTT\s*\n/, '');

  // Remove timestamp lines (00:00:00.000 --> 00:00:05.000)
  cleaned = cleaned.replace(/\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}\s*\n/g, '');

  // Remove cue identifiers (numbers on their own line)
  cleaned = cleaned.replace(/^\d+\s*\n/gm, '');

  // Remove alignment tags and other VTT formatting
  cleaned = cleaned.replace(/<[^>]+>/g, '');

  // Collapse multiple newlines to single newline
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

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
 */
export async function listChannelVideosInRange(
  channelId: string,
  startDate: string,
  endDate: string,
  maxVideos: number
): Promise<YouTubeVideo[]> {
  validateYouTubeId(channelId, 'channel');
  const cmd = [
    'yt-dlp',
    '--flat-playlist',
    '--dump-json',
    '--no-warnings',
    '--dateafter', formatDateForYtDlp(startDate),
    '--datebefore', formatDateForYtDlp(endDate),
    '--playlist-end', String(maxVideos),
    `https://www.youtube.com/channel/${channelId}/videos`,
  ].join(' ');

  const { stdout } = await execAsync(cmd, { maxBuffer: 50 * 1024 * 1024 });

  const lines = stdout.trim().split('\n').filter(Boolean);
  const videos: YouTubeVideo[] = [];

  for (const line of lines) {
    try {
      const info: any = JSON.parse(line);
      videos.push({
        id: info.id,
        title: info.title,
        channelId: info.channel_id,
        publishedAt: parseUploadDate(info.upload_date),
        duration: info.duration,
      });
    } catch {
      continue;
    }

    if (videos.length >= maxVideos) break;
  }

  return videos;
}

/**
 * Fetches transcript for a YouTube video using yt-dlp
 */
export async function getVideoTranscript(videoId: string): Promise<{
  videoId: string;
  text: string | null;
}> {
  validateYouTubeId(videoId, 'video');
  const url = `https://www.youtube.com/watch?v=${videoId}`;

  const cmd = `yt-dlp --write-auto-sub --sub-lang en --skip-download --print "%(subtitles)s" "${url}"`;

  try {
    const { stdout } = await execAsync(cmd);

    // If we get output, clean it and return
    const text = stdout.trim().length > 0 ? cleanVttTranscript(stdout) : stdout.trim();

    return {
      videoId,
      text,
    };
  } catch (error) {
    // If no transcript available, return null text instead of throwing
    return {
      videoId,
      text: null,
    };
  }
}

import { loadChannels, type ChannelConfig } from '../config/channels.js';

export async function loadChannelConfig(path: string): Promise<ChannelConfig[]> {
  return loadChannels(path);
}
