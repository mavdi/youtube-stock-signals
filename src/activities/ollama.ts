import { getConfig } from '../config/env.js';
import { extractionResultSchema } from '../lib/schema.js';
import type { ExtractionResult } from '../lib/schema.js';
import { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_USER_PROMPT, FIX_JSON_PROMPT } from '../lib/prompts.js';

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
 * Parses and validates mentions from LLM response
 */
function parseAndValidateMentions(videoId: string, jsonResponse: string): ExtractionResult {
  // Parse JSON
  const parsed = JSON.parse(jsonResponse);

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
 * Extracts stock mentions with sentiment from a video transcript using Ollama
 * Retries on malformed JSON up to MAX_RETRIES times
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

  let lastError: Error | null = null;

  // Initial attempt
  try {
    const response = await callOllama(
      EXTRACTION_SYSTEM_PROMPT,
      EXTRACTION_USER_PROMPT(transcript)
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
    `Failed to extract mentions from video ${videoId} after ${MAX_RETRIES} retries: ${lastError?.message}`
  );
  return [];
}
