import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractMentionsFromTranscript } from '../../activities/ollama.js';

// Mock fetch globally
global.fetch = vi.fn();

// Mock config module
vi.mock('../../config/env.js', () => ({
  getConfig: vi.fn(() => ({
    tiingoApiKey: 'test-key',
    databasePath: './test.db',
    ollamaHost: 'http://localhost:11434',
    ollamaModel: 'mistral',
    temporalAddress: 'localhost:7233',
    temporalNamespace: 'default',
    temporalTaskQueue: 'test-queue',
    scrapeStaggerMs: 1000,
    maxVideosPerChannel: 10,
    accuracyCheckDays: 7,
    accuracyThresholdPct: 2,
  })),
  resetConfigCache: vi.fn(),
}));

const mockFetch = vi.mocked(fetch);

describe('ollama activities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractMentionsFromTranscript', () => {
    it('extracts multiple tickers from transcript', async () => {
      const transcript = 'I think AAPL is going to the moon, and TSLA looks weak. This is a long enough transcript to pass the minimum length requirement for LLM processing.';

      const ollamaResponse = JSON.stringify([
        {
          ticker: 'AAPL',
          sentiment: 'bullish',
          confidence: 0.9,
          reasoning: 'Speaker is very positive',
        },
        {
          ticker: 'TSLA',
          sentiment: 'bearish',
          confidence: 0.7,
          reasoning: 'Speaker thinks it looks weak',
        },
      ]);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: ollamaResponse }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(result).toHaveLength(2);
      expect(result[0].ticker).toBe('AAPL');
      expect(result[0].sentiment).toBe('bullish');
      expect(result[0].confidence).toBe(0.9);
      expect(result[1].ticker).toBe('TSLA');
      expect(result[1].sentiment).toBe('bearish');
    });

    it('returns empty array when no tickers found', async () => {
      const transcript = 'This video is just about the economy in general, with no specific stock mentions. Just a general discussion about economic trends and patterns overall.';

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: '[]' }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(result).toHaveLength(0);
    });

    it('normalizes ticker symbols to uppercase', async () => {
      const transcript = 'I like aapl and msft as long term investments. These are great companies with solid fundamentals and strong growth potential over time.';

      const ollamaResponse = JSON.stringify([
        { ticker: 'aapl', sentiment: 'bullish', confidence: 0.8, reasoning: 'Good stock' },
        { ticker: 'MSFT', sentiment: 'bullish', confidence: 0.7, reasoning: 'Also good' },
      ]);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: ollamaResponse }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(result[0].ticker).toBe('AAPL');
      expect(result[1].ticker).toBe('MSFT');
    });

    it('retries on malformed JSON', async () => {
      const transcript = 'AAPL looks good for growth investors looking for strong tech exposure. The fundamentals are solid and the chart looks constructive here.';

      // First call returns malformed JSON
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: 'This is not JSON, but here: [{"ticker": "AAPL"' }),
      } as Response);

      // Second call (retry) returns valid JSON
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          response: JSON.stringify([
            { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, reasoning: 'Good' },
          ]),
        }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(1);
      expect(result[0].ticker).toBe('AAPL');
    });

    it('returns empty array after max retries on malformed JSON', async () => {
      const transcript = 'AAPL looks good for growth investors looking for strong tech exposure. The fundamentals are solid and the chart looks constructive here.';

      // All calls return malformed JSON
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ response: 'Not valid JSON at all!' }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      // Should try initial + 2 retries = 3 total
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result).toHaveLength(0);
    });

    it('filters out invalid sentiments', async () => {
      const transcript = 'Stocks are interesting to analyze from various perspectives including technical analysis, fundamental analysis, and market sentiment overall.';

      const ollamaResponse = JSON.stringify([
        { ticker: 'AAPL', sentiment: 'bullish', confidence: 0.8, reasoning: 'Good' },
        { ticker: 'TSLA', sentiment: 'neutral', confidence: 0.5, reasoning: 'Meh' }, // Invalid
        { ticker: 'MSFT', sentiment: 'bearish', confidence: 0.7, reasoning: 'Bad' },
        { ticker: 'GOOGL', sentiment: 'unknown', confidence: 0.3, reasoning: 'Unclear' }, // Invalid
      ]);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: ollamaResponse }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(result).toHaveLength(2);
      expect(result[0].ticker).toBe('AAPL');
      expect(result[1].ticker).toBe('MSFT');
    });

    it('clamps confidence values to 0-1 range', async () => {
      const transcript = 'Stock predictions require careful analysis of multiple factors including market trends, company performance, and macroeconomic conditions overall.';

      const ollamaResponse = JSON.stringify([
        { ticker: 'AAPL', sentiment: 'bullish', confidence: 1.5, reasoning: 'Too high' },
        { ticker: 'TSLA', sentiment: 'bearish', confidence: -0.2, reasoning: 'Too low' },
        { ticker: 'MSFT', sentiment: 'bullish', confidence: 0.5, reasoning: 'Just right' },
      ]);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ response: ollamaResponse }),
      } as Response);

      const result = await extractMentionsFromTranscript('video123', transcript);

      expect(result).toHaveLength(3);
      expect(result[0].confidence).toBe(1.0); // Clamped from 1.5
      expect(result[1].confidence).toBe(0.0); // Clamped from -0.2
      expect(result[2].confidence).toBe(0.5); // Unchanged
    });

    it('throws on network error', async () => {
      const transcript = 'AAPL looks good for growth investors looking for strong tech exposure. The fundamentals are solid and the chart looks constructive here.';

      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      await expect(extractMentionsFromTranscript('video123', transcript)).rejects.toThrow(
        'Network error'
      );
    });

    it('throws on non-ok response', async () => {
      const transcript = 'AAPL looks good for growth investors looking for strong tech exposure. The fundamentals are solid and the chart looks constructive here.';

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      } as Response);

      await expect(extractMentionsFromTranscript('video123', transcript)).rejects.toThrow(
        'Ollama API error: 500 Internal Server Error'
      );
    });

    it('returns empty array for very short transcripts without calling Ollama', async () => {
      const shortTranscript = 'Just a few words here, definitely under 100 chars';

      const result = await extractMentionsFromTranscript('video123', shortTranscript);

      expect(result).toHaveLength(0);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
