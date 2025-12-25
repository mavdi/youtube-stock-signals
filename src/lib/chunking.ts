export const MAX_CHUNK_SIZE = 8000;  // characters
export const OVERLAP_SENTENCES = 2;  // sentences to overlap between chunks

/**
 * Split transcript into chunks on sentence boundaries.
 *
 * @param transcript - The full transcript text
 * @returns Array of transcript chunks
 */
export function chunkTranscript(transcript: string): string[] {
  if (transcript.length <= MAX_CHUNK_SIZE) {
    return [transcript];
  }

  // Split into sentences (handles ., !, ?)
  const sentences = transcript.split(/(?<=[.!?])\s+/);

  const chunks: string[] = [];
  let currentChunk: string[] = [];
  let currentLength = 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];

    if (currentLength + sentence.length > MAX_CHUNK_SIZE && currentChunk.length > 0) {
      // Save current chunk
      chunks.push(currentChunk.join(' ').trim());

      // Start new chunk with overlap (last N sentences from previous)
      const overlapStart = Math.max(0, currentChunk.length - OVERLAP_SENTENCES);
      currentChunk = currentChunk.slice(overlapStart);
      currentLength = currentChunk.join(' ').length;
    }

    currentChunk.push(sentence);
    currentLength += sentence.length + 1; // +1 for space
  }

  // Don't forget the last chunk
  if (currentChunk.length > 0) {
    const lastChunk = currentChunk.join(' ').trim();
    if (lastChunk.length > 0) {
      chunks.push(lastChunk);
    }
  }

  return chunks;
}
