import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  // Required
  TIINGO_API_KEY: z.string().min(1, 'TIINGO_API_KEY is required'),

  // Optional with defaults
  DATABASE_PATH: z.string().default('./data/alpha.db'),
  OLLAMA_HOST: z.string().default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().default('mistral'),
  TEMPORAL_ADDRESS: z.string().default('localhost:7233'),
  TEMPORAL_NAMESPACE: z.string().default('default'),
  TEMPORAL_TASK_QUEUE: z.string().default('alpha-pipeline'),
  SCRAPE_STAGGER_MS: z.coerce.number().default(36000),
  MAX_VIDEOS_PER_CHANNEL: z.coerce.number().default(50),
  ACCURACY_CHECK_DAYS: z.coerce.number().default(14),
  ACCURACY_THRESHOLD_PCT: z.coerce.number().default(2),
});

export interface Config {
  tiingoApiKey: string;
  databasePath: string;
  ollamaHost: string;
  ollamaModel: string;
  temporalAddress: string;
  temporalNamespace: string;
  temporalTaskQueue: string;
  scrapeStaggerMs: number;
  maxVideosPerChannel: number;
  accuracyCheckDays: number;
  accuracyThresholdPct: number;
}

let cachedConfig: Config | null = null;

export function getConfig(): Config {
  if (cachedConfig) return cachedConfig;

  const parsed = envSchema.parse(process.env);

  // Additional validation for accuracy settings
  if (parsed.ACCURACY_CHECK_DAYS <= 0) {
    throw new Error('ACCURACY_CHECK_DAYS must be a positive integer');
  }

  if (parsed.ACCURACY_THRESHOLD_PCT < 0) {
    throw new Error('ACCURACY_THRESHOLD_PCT must be non-negative');
  }

  cachedConfig = {
    tiingoApiKey: parsed.TIINGO_API_KEY,
    databasePath: parsed.DATABASE_PATH,
    ollamaHost: parsed.OLLAMA_HOST,
    ollamaModel: parsed.OLLAMA_MODEL,
    temporalAddress: parsed.TEMPORAL_ADDRESS,
    temporalNamespace: parsed.TEMPORAL_NAMESPACE,
    temporalTaskQueue: parsed.TEMPORAL_TASK_QUEUE,
    scrapeStaggerMs: parsed.SCRAPE_STAGGER_MS,
    maxVideosPerChannel: parsed.MAX_VIDEOS_PER_CHANNEL,
    accuracyCheckDays: parsed.ACCURACY_CHECK_DAYS,
    accuracyThresholdPct: parsed.ACCURACY_THRESHOLD_PCT,
  };

  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
