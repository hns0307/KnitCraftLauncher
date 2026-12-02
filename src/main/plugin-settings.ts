import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { exactObject } from '../shared/contracts/handshake.js';
import { DEFAULT_PLUGIN_APPEARANCE, isPluginAppearance, isPluginId } from '../shared/contracts/plugins.js';
import type { PluginAppearance } from '../shared/contracts/plugins.js';
import { guardDirectory, readRegular } from '../services/storage/files.js';

export interface PluginSettings {
  version: 1;
  enabled: Record<string, boolean>;
  appearance: PluginAppearance;
}

export function defaultPluginSettings(): PluginSettings {
  return { version: 1, enabled: {}, appearance: DEFAULT_PLUGIN_APPEARANCE };
}

function decode(text: string): PluginSettings {
  const input: unknown = JSON.parse(text);
  if (!exactObject(input, ['version', 'enabled', 'appearance']) || input.version !== 1 || !isPluginAppearance(input.appearance)
    || !input.enabled || Array.isArray(input.enabled) || typeof input.enabled !== 'object'
    || Object.keys(input.enabled).length > 256
    || !Object.entries(input.enabled).every(([id, enabled]) => isPluginId(id) && typeof enabled === 'boolean')) {
    throw new Error('INVALID_PLUGIN_SETTINGS');
  }
  return { version: 1, enabled: input.enabled as Record<string, boolean>, appearance: input.appearance };
}

/** Shared by both editions. An unrecognized file is preserved and starts with the official UI. */
export async function openPluginSettings(directory: string, safeMode: boolean) {
  let file: string | undefined;
  let settings = defaultPluginSettings();
  try {
    const target = path.join(await guardDirectory(directory), 'plugins.json');
    const contents = await readRegular(target, 65536);
    if (contents) settings = decode(contents.toString('utf8'));
    file = target;
  } catch { console.warn('PLUGIN_SETTINGS_UNAVAILABLE'); }

  return {
    settings,
    safeMode,
    async save(next: PluginSettings): Promise<void> {
      if (!file) throw new Error('PLUGIN_SETTINGS_UNAVAILABLE');
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        const writer = await open(temporary, 'wx', 0o600);
        try { await writer.writeFile(JSON.stringify(next), 'utf8'); await writer.sync(); }
        finally { await writer.close(); }
        await rename(temporary, file);
      } finally { await unlink(temporary).catch(() => {}); }
    },
  };
}
