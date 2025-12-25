import { describe, it, expect, vi, beforeEach } from 'vitest';
import { listChannelVideos, getVideoTranscript, listChannelVideosInRange, fetchChannelMetadata } from '../../activities/youtube.js';
import { exec } from 'child_process';
import { readFile, readdir } from 'fs/promises';

vi.mock('child_process', () => ({
  exec: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  readdir: vi.fn(),
  unlink: vi.fn().mockResolvedValue(undefined),
}));

const mockExec = vi.mocked(exec);
const mockReadFile = vi.mocked(readFile);
const mockReaddir = vi.mocked(readdir);

describe('youtube activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listChannelVideos', () => {
    it('parses yt-dlp output into video objects', async () => {
      const ytDlpOutput = JSON.stringify([
        {
          id: 'abc123',
          title: 'Stock Market Update',
          channel_id: 'UC123',
          upload_date: '20241215',
          duration: 1234,
        },
      ]);

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideos('UC123', 10);

      expect(videos).toHaveLength(1);
      expect(videos[0].id).toBe('abc123');
      expect(videos[0].title).toBe('Stock Market Update');
      expect(videos[0].publishedAt).toBe('2024-12-15T00:00:00.000Z');
    });

    it('limits results to maxVideos', async () => {
      const ytDlpOutput = JSON.stringify([
        { id: '1', title: 'V1', channel_id: 'UC123', upload_date: '20241215', duration: 100 },
        { id: '2', title: 'V2', channel_id: 'UC123', upload_date: '20241214', duration: 100 },
        { id: '3', title: 'V3', channel_id: 'UC123', upload_date: '20241213', duration: 100 },
      ]);

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideos('UC123', 2);

      expect(videos).toHaveLength(2);
    });

    it('throws on yt-dlp error', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(new Error('yt-dlp failed'), { stdout: '', stderr: 'error' });
        return {} as any;
      });

      await expect(listChannelVideos('UC123', 10)).rejects.toThrow('yt-dlp failed');
    });
  });

  describe('getVideoTranscript', () => {
    it('returns transcript text from yt-dlp', async () => {
      const vttContent = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:05.000
This is the transcript text for the video.`;

      // Mock exec to succeed (yt-dlp writes to file)
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: '', stderr: '' });
        return {} as any;
      });

      // Mock readdir to find the subtitle file
      mockReaddir.mockResolvedValue(['transcript_abc123_12345.en.vtt'] as any);

      // Mock readFile to return VTT content
      mockReadFile.mockResolvedValue(vttContent);

      const result = await getVideoTranscript('abc123');

      expect(result.videoId).toBe('abc123');
      expect(result.text).toBe('This is the transcript text for the video.');
    });

    it('returns null text when no transcript available', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(
          new Error('No subtitles'),
          { stdout: '', stderr: 'ERROR: No subtitles' }
        );
        return {} as any;
      });

      const result = await getVideoTranscript('abc123');

      expect(result.videoId).toBe('abc123');
      expect(result.text).toBeNull();
    });
  });

  describe('listChannelVideosInRange', () => {
    it('filters videos by date range in code', async () => {
      // Return videos with various dates - implementation filters in code
      const ytDlpOutput = [
        '{"id": "before", "title": "Before Range", "channel_id": "UC123", "upload_date": "20231215", "duration": 100}',
        '{"id": "in_range", "title": "In Range", "channel_id": "UC123", "upload_date": "20240615", "duration": 100}',
        '{"id": "after", "title": "After Range", "channel_id": "UC123", "upload_date": "20250115", "duration": 100}',
      ].join('\n');

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideosInRange('UC123', '2024-01-01', '2024-12-31', 100);

      // Only the video within date range should be returned
      expect(videos).toHaveLength(1);
      expect(videos[0].id).toBe('in_range');
    });

    it('parses videos within date range', async () => {
      const ytDlpOutput = [
        '{"id": "vid1", "title": "Jan Video", "channel_id": "UC123", "upload_date": "20240115", "duration": 100}',
        '{"id": "vid2", "title": "Mar Video", "channel_id": "UC123", "upload_date": "20240315", "duration": 200}',
      ].join('\n');

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: ytDlpOutput, stderr: '' });
        return {} as any;
      });

      const videos = await listChannelVideosInRange('UC123', '2024-01-01', '2024-12-31', 100);

      expect(videos).toHaveLength(2);
      expect(videos[0].id).toBe('vid1');
      expect(videos[1].id).toBe('vid2');
    });
  });

  describe('command injection protection', () => {
    it('rejects channel ID with command injection attempt', async () => {
      await expect(
        listChannelVideos('; rm -rf /', 10)
      ).rejects.toThrow('Invalid YouTube channel ID');
    });

    it('rejects channel ID with semicolons', async () => {
      await expect(
        listChannelVideos('UC123; echo hacked', 10)
      ).rejects.toThrow('Invalid YouTube channel ID');
    });

    it('rejects video ID with special characters', async () => {
      await expect(
        getVideoTranscript('abc123` whoami `')
      ).rejects.toThrow('Invalid YouTube video ID');
    });

    it('rejects channel ID with spaces in listChannelVideosInRange', async () => {
      await expect(
        listChannelVideosInRange('UC 123', '2024-01-01', '2024-12-31', 100)
      ).rejects.toThrow('Invalid YouTube channel ID');
    });

    it('accepts valid channel ID with hyphens and underscores', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: '[]', stderr: '' });
        return {} as any;
      });

      await expect(
        listChannelVideos('UC_test-123', 10)
      ).resolves.toBeDefined();
    });

    it('accepts valid video ID with hyphens and underscores', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: '', stderr: '' });
        return {} as any;
      });

      await expect(
        getVideoTranscript('dQw4w9WgXcQ')
      ).resolves.toBeDefined();
    });
  });

  describe('fetchChannelMetadata', () => {
    it('should return subscriber count, video count, and description', async () => {
      const mockMetadata = JSON.stringify({
        channel_follower_count: 125000,
        description: 'Test channel description',
      });

      const mockVideoIds = 'video1\nvideo2\nvideo3\nvideo4\nvideo5\n';

      let callCount = 0;
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        callCount++;

        // First call: fetch metadata
        if (callCount === 1) {
          (callback as Function)(null, { stdout: mockMetadata, stderr: '' });
        }
        // Second call: fetch video count
        else {
          (callback as Function)(null, { stdout: mockVideoIds, stderr: '' });
        }
        return {} as any;
      });

      const result = await fetchChannelMetadata('UC123');

      expect(result).toHaveProperty('subscriberCount');
      expect(result).toHaveProperty('videoCount');
      expect(result).toHaveProperty('description');
      expect(result.subscriberCount).toBe(125000);
      expect(result.videoCount).toBe(5);
      expect(result.description).toBe('Test channel description');
    });

    it('should return null values for private/unavailable channel', async () => {
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(new Error('Channel not found'), { stdout: '', stderr: 'ERROR: Channel not found' });
        return {} as any;
      });

      const result = await fetchChannelMetadata('UC_invalid_channel_id');

      expect(result.subscriberCount).toBeNull();
      expect(result.videoCount).toBeNull();
      expect(result.description).toBeNull();
    });

    it('should handle missing metadata fields gracefully', async () => {
      const mockMetadata = JSON.stringify({
        // No channel_follower_count or description
      });

      const mockVideoIds = '';

      let callCount = 0;
      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        callCount++;

        if (callCount === 1) {
          (callback as Function)(null, { stdout: mockMetadata, stderr: '' });
        } else {
          (callback as Function)(null, { stdout: mockVideoIds, stderr: '' });
        }
        return {} as any;
      });

      const result = await fetchChannelMetadata('UC123');

      expect(result.subscriberCount).toBeNull();
      expect(result.videoCount).toBe(0);
      expect(result.description).toBeNull();
    });

    it('should reject invalid channel ID', async () => {
      await expect(
        fetchChannelMetadata('UC123; rm -rf /')
      ).rejects.toThrow('Invalid YouTube channel ID');
    });
  });
});
