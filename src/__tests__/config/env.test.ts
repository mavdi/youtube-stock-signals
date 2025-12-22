import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getConfig, resetConfigCache } from '../../config/env.js';

describe('env config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    resetConfigCache();
    process.env = { ...originalEnv };
    // Clear all relevant env vars to test defaults
    delete process.env.OLLAMA_HOST;
    delete process.env.OLLAMA_MODEL;
    delete process.env.TIINGO_API_KEY;
    delete process.env.DATABASE_PATH;
    delete process.env.ACCURACY_CHECK_DAYS;
    delete process.env.ACCURACY_THRESHOLD_PCT;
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

  it('throws if ACCURACY_CHECK_DAYS is zero', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.ACCURACY_CHECK_DAYS = '0';

    resetConfigCache();
    expect(() => getConfig()).toThrow('ACCURACY_CHECK_DAYS must be a positive integer');
  });

  it('throws if ACCURACY_CHECK_DAYS is negative', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.ACCURACY_CHECK_DAYS = '-5';

    resetConfigCache();
    expect(() => getConfig()).toThrow('ACCURACY_CHECK_DAYS must be a positive integer');
  });

  it('throws if ACCURACY_THRESHOLD_PCT is negative', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.ACCURACY_THRESHOLD_PCT = '-1';

    resetConfigCache();
    expect(() => getConfig()).toThrow('ACCURACY_THRESHOLD_PCT must be non-negative');
  });

  it('allows ACCURACY_THRESHOLD_PCT to be zero', () => {
    process.env.TIINGO_API_KEY = 'test-key';
    process.env.ACCURACY_THRESHOLD_PCT = '0';

    resetConfigCache();
    const config = getConfig();
    expect(config.accuracyThresholdPct).toBe(0);
  });
});
