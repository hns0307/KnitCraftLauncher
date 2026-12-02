import { PACK_CAPABILITY, PACK_CHANNEL } from '../contracts/packs.js';

/** First-party plugin declared by the bundled application. */
export const FIXED_PACK_PLUGIN = {
  id: 'oucl.fixed-pack-preview',
  capability: PACK_CAPABILITY,
  channel: PACK_CHANNEL,
  placement: 'downloads.minecraft',
  enabledByDefault: true,
} as const;
