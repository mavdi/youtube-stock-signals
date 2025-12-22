import { describe, it, expect } from 'vitest';
import { loadChannels, type ChannelConfig } from '../../config/channels.js';
import { writeFileSync, unlinkSync } from 'fs';

const TEST_CONFIG_PATH = './src/__tests__/fixtures/test-channels.json';

describe('channel config loader', () => {
  it('loads channels from JSON file', () => {
    const testChannels: ChannelConfig[] = [
      { id: 'UC123', name: 'Channel One' },
      { id: 'UC456', name: 'Channel Two' },
    ];
    writeFileSync(TEST_CONFIG_PATH, JSON.stringify({ channels: testChannels }));

    const channels = loadChannels(TEST_CONFIG_PATH);

    expect(channels).toHaveLength(2);
    expect(channels[0].id).toBe('UC123');
    expect(channels[1].name).toBe('Channel Two');

    unlinkSync(TEST_CONFIG_PATH);
  });

  it('throws on invalid config structure', () => {
    writeFileSync(TEST_CONFIG_PATH, JSON.stringify({ invalid: true }));

    expect(() => loadChannels(TEST_CONFIG_PATH)).toThrow();

    unlinkSync(TEST_CONFIG_PATH);
  });

  it('throws on missing file', () => {
    expect(() => loadChannels('./nonexistent.json')).toThrow();
  });
});
