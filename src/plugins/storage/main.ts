import { mkdir } from 'node:fs/promises';
import { StorageClient } from '../../services/workers/storage-client.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const { metadata, worker } = context.environment;
  await mkdir(metadata, { recursive: true });
  const storage = await StorageClient.open(worker('entry.cjs'), metadata);
  context.onDispose(() => storage.close());
  context.provide('storage', storage);
}
