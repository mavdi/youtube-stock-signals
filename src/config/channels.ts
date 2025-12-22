import { readFileSync } from 'fs';
import { z } from 'zod';

const channelConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
});

const channelsFileSchema = z.object({
  channels: z.array(channelConfigSchema),
});

export type ChannelConfig = z.infer<typeof channelConfigSchema>;

export function loadChannels(path: string): ChannelConfig[] {
  const content = readFileSync(path, 'utf-8');
  const parsed = JSON.parse(content);
  const validated = channelsFileSchema.parse(parsed);
  return validated.channels;
}
