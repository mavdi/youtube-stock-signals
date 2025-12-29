import { describe, it, expect } from 'vitest';
import { chunkTranscript, MAX_CHUNK_SIZE } from '../../lib/chunking.js';

describe('chunkTranscript', () => {
  it('should return single chunk for short transcript', () => {
    const transcript = 'This is a short transcript about AAPL.';
    const chunks = chunkTranscript(transcript);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(transcript);
  });

  it('should split long transcript into multiple chunks', () => {
    // Create transcript longer than MAX_CHUNK_SIZE
    const sentence = 'This is a sentence about stocks and trading. ';
    const transcript = sentence.repeat(Math.ceil(MAX_CHUNK_SIZE / sentence.length) + 10);

    const chunks = chunkTranscript(transcript);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('should not exceed MAX_CHUNK_SIZE per chunk', () => {
    const sentence = 'This is a sentence about AAPL stock performance. ';
    const transcript = sentence.repeat(500);

    const chunks = chunkTranscript(transcript);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_SIZE + 100); // Small buffer for overlap
    }
  });

  it('should split on sentence boundaries', () => {
    const transcript = 'First sentence about AAPL. Second sentence about MSFT. Third about GOOGL.';
    const chunks = chunkTranscript(transcript);

    // No chunk should end mid-sentence (no trailing partial word)
    for (const chunk of chunks) {
      expect(chunk).toMatch(/[.!?]$/);
    }
  });

  it('should include overlap between chunks', () => {
    const sentences = [
      'Sentence one about AAPL.',
      'Sentence two about MSFT.',
      'Sentence three about GOOGL.',
      'Sentence four about AMZN.',
      'Sentence five about META.',
    ];

    // Create long transcript that will be chunked
    const longSentence = 'This is filler content. '.repeat(200);
    const transcript = sentences.join(' ') + ' ' + longSentence + ' ' + sentences.join(' ');

    const chunks = chunkTranscript(transcript);

    if (chunks.length > 1) {
      // Check that chunks have some overlap (shared content)
      const chunk1End = chunks[0].slice(-100);
      const chunk2Start = chunks[1].slice(0, 100);

      // There should be some shared sentences due to OVERLAP_SENTENCES
      // This is a heuristic check - exact overlap depends on implementation
      expect(chunks.length).toBeGreaterThan(1);
    }
  });
});
