import { getConfig } from '../config/env.js';
import { extractionResultSchema } from '../lib/schema.js';
import type { ExtractionResult } from '../lib/schema.js';
import { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_USER_PROMPT, FIX_JSON_PROMPT } from '../lib/prompts.js';
import { chunkTranscript } from '../lib/chunking.js';
import { mergeAndDedupe, filterLowConfidence } from '../lib/merge-extractions.js';

const MAX_RETRIES = 2;
const MIN_TRANSCRIPT_LENGTH = 100;

/**
 * Calls Ollama API to generate text
 */
async function callOllama(systemPrompt: string, userPrompt: string): Promise<string> {
  const config = getConfig();

  const response = await fetch(`${config.ollamaHost}/api/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.ollamaModel,
      prompt: `${systemPrompt}\n\n${userPrompt}`,
      stream: false,
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json() as { response: string };
  return data.response;
}

/**
 * Strips markdown code block formatting from LLM response
 */
function stripMarkdownCodeBlock(response: string): string {
  let cleaned = response.trim();

  // Remove ```json or ``` at the start
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }

  // Remove ``` at the end
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }

  return cleaned.trim();
}

/**
 * Parses and validates mentions from LLM response
 */
function parseAndValidateMentions(videoId: string, jsonResponse: string): ExtractionResult {
  // Strip markdown code blocks if present
  const cleanedResponse = stripMarkdownCodeBlock(jsonResponse);

  // Parse JSON
  const parsed = JSON.parse(cleanedResponse);

  // Ensure it's an array
  if (!Array.isArray(parsed)) {
    throw new Error('Expected array from LLM');
  }

  // Pre-process: clamp confidence and normalize tickers before validation
  const preprocessed = parsed.map(item => ({
    ...item,
    ticker: typeof item.ticker === 'string' ? item.ticker.toUpperCase() : item.ticker,
    confidence: typeof item.confidence === 'number'
      ? Math.max(0, Math.min(1, item.confidence))
      : item.confidence,
  }));

  // Validate with schema using safeParse to filter out invalid items
  const results: ExtractionResult = [];

  for (const item of preprocessed) {
    const result = extractionResultSchema.element.safeParse(item);
    if (result.success) {
      results.push(result.data);
    }
  }

  return results;
}

/**
 * Extracts mentions from a single chunk of transcript
 * Retries on malformed JSON up to MAX_RETRIES times
 */
async function extractFromSingleChunk(videoId: string, chunk: string): Promise<ExtractionResult> {
  let lastError: Error | null = null;

  // Initial attempt
  try {
    const response = await callOllama(
      EXTRACTION_SYSTEM_PROMPT,
      EXTRACTION_USER_PROMPT(chunk)
    );
    return parseAndValidateMentions(videoId, response);
  } catch (error) {
    // If it's a network/API error (not JSON parse error), throw immediately
    if (error instanceof Error && !error.message.includes('JSON')) {
      throw error;
    }
    lastError = error as Error;
  }

  // Retry with fix prompt on JSON parse errors
  for (let retry = 0; retry < MAX_RETRIES; retry++) {
    try {
      const response = await callOllama(EXTRACTION_SYSTEM_PROMPT, FIX_JSON_PROMPT);
      return parseAndValidateMentions(videoId, response);
    } catch (error) {
      // If it's a network/API error, throw immediately
      if (error instanceof Error && !error.message.includes('JSON')) {
        throw error;
      }
      lastError = error as Error;
    }
  }

  // After all retries failed, return empty array
  console.warn(
    `Failed to extract mentions from chunk after ${MAX_RETRIES} retries: ${lastError?.message}`
  );
  return [];
}

/**
 * Extracts stock mentions with sentiment from a video transcript using Ollama
 * Handles long transcripts by chunking and merging results
 */
export async function extractMentionsFromTranscript(
  videoId: string,
  transcript: string
): Promise<ExtractionResult> {
  // Skip very short transcripts
  if (transcript.length < MIN_TRANSCRIPT_LENGTH) {
    console.log(`Skipping LLM extraction for ${videoId}: transcript too short (${transcript.length} chars)`);
    return [];
  }

  // Split into chunks
  const chunks = chunkTranscript(transcript);

  // If single chunk, throw errors immediately (backward compatible)
  if (chunks.length === 1) {
    const result = await extractFromSingleChunk(videoId, chunks[0]);
    return filterLowConfidence(result);
  }

  // Extract from each chunk
  const chunkResults: ExtractionResult[] = [];
  for (const chunk of chunks) {
    try {
      const result = await extractFromSingleChunk(videoId, chunk);
      chunkResults.push(result);
    } catch (error) {
      // Log but continue with other chunks
      console.error('Chunk extraction failed:', error);
      chunkResults.push([]);
    }
  }

  // Merge and dedupe
  const { merged, conflicts } = mergeAndDedupe(chunkResults);

  if (conflicts.length > 0) {
    console.warn('Sentiment conflicts detected:', conflicts);
  }

  // Filter low confidence
  return filterLowConfidence(merged);
}
