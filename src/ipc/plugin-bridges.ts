import type { IpcRenderer } from 'electron';
import type { PluginManifest } from '../shared/plugins/manifest.js';

export type PreloadTransport = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>;
export interface PreloadPlugin {
  manifest: PluginManifest;
  entry(ipc: PreloadTransport): object;
}

/** Binds a factory to only the request and event channels declared by its bundled plugin. */
export function createPluginBridges(plugins: readonly PreloadPlugin[], ipc: PreloadTransport): object {
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const { manifest, entry } of plugins) {
    const allowed = (channel: string, channels: readonly string[] | undefined): void => {
      if (!channels?.includes(channel)) throw new Error('Undeclared plugin IPC channel');
    };
    const scoped: PreloadTransport = {
      invoke: (channel, ...args: unknown[]) => {
        allowed(channel, manifest.channels);
        return ipc.invoke(channel, ...args);
      },
      on(channel, listener) {
        allowed(channel, manifest.events);
        ipc.on(channel, listener);
        return this as IpcRenderer;
      },
      removeListener(channel, listener) {
        allowed(channel, manifest.events);
        ipc.removeListener(channel, listener);
        return this as IpcRenderer;
      },
    };
    for (const [method, implementation] of Object.entries(entry(scoped))) {
      if (method === 'handshake' || method in result || typeof implementation !== 'function') {
        throw new Error('Invalid or duplicate bundled bridge method: ' + method);
      }
      result[method] = implementation;
    }
  }
  return result;
}
