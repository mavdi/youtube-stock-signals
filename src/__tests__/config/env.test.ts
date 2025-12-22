import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getConfig, resetConfigCache } from '../../config/env.js';

describe('env config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    resetConfigCache();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    resetConfigCache();
  });

  it('loads required environment variables', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.DATABASE_PATH = './test.db';

    resetConfigCache();
    const config = getConfig();

    expect(config.tiingoApiKey).toBe('test-key');
    expect(config.databasePath).toBe('./test.db');
  });

  it('uses defaults for optional variables', () => {
    process.env.TIINGO_API_KEY = 'test-key';

    resetConfigCache();
    const config = getConfig();

    expect(config.ollamaHost).toBe('http://localhost:11434');
    expect(config.ollamaModel).toBe('mistral');
    expect(config.accuracyCheckDays).toBe(14);
    expect(config.accuracyThresholdPct).toBe(2);
  });

  it('throws if TIINGO_API_KEY is missing', () => {
    delete process.env.TIINGO_API_KEY;

    resetConfigCache();
    expect(() => getConfig()).toThrow();
  });
});
