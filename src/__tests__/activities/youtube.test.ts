import { describe, it, expect, vi, beforeEach } from 'vitest';
import { listChannelVideos, getVideoTranscript } from '../../activities/youtube.js';
import { exec } from 'child_process';

vi.mock('child_process', () => ({
  exec: vi.fn(),
}));

const mockExec = vi.mocked(exec);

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
      const transcriptOutput = 'This is the transcript text for the video.';

      mockExec.mockImplementation((cmd, opts, callback) => {
        if (typeof opts === 'function') {
          callback = opts;
        }
        (callback as Function)(null, { stdout: transcriptOutput, stderr: '' });
        return {} as any;
      });

      const result = await getVideoTranscript('abc123');

      expect(result.videoId).toBe('abc123');
      expect(result.text).toBe(transcriptOutput);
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
});
