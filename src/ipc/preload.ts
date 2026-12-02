import { contextBridge, ipcRenderer } from 'electron';
import plugins, { capabilities } from 'oucl:plugins/preload';
import { CONTRACT_VERSION, HANDSHAKE_CHANNEL, HANDSHAKE_TIMEOUT_MS, isHandshakeResult } from '../shared/contracts/handshake.js';
import type { HandshakeResult } from '../shared/contracts/handshake.js';
import { handshakeFailure } from './handshake.js';
import { createPluginBridges } from './plugin-bridges.js';
import { createPluginHostBridge } from './preload-plugin-host.js';

const bridge = Object.freeze({
  ...createPluginBridges(plugins, ipcRenderer),
  plugins: createPluginHostBridge(ipcRenderer),
  async handshake(): Promise<HandshakeResult> {
    const requestId = globalThis.crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<HandshakeResult>(resolve => {
        timer = setTimeout(() => resolve(handshakeFailure(requestId, 'TIMEOUT', requestId)), HANDSHAKE_TIMEOUT_MS);
      });
      const reply: unknown = await Promise.race([
        ipcRenderer.invoke(HANDSHAKE_CHANNEL, { contractVersion: CONTRACT_VERSION, requestId, payload: { supportedVersions: [1] } }),
        timeout,
      ]);
      return isHandshakeResult(reply, requestId, capabilities) ? reply : handshakeFailure(requestId, 'UNAVAILABLE', requestId);
    } catch {
      return handshakeFailure(requestId, 'UNAVAILABLE', requestId);
    } finally { if (timer !== undefined) clearTimeout(timer); }
  },
});
contextBridge.exposeInMainWorld('oucl', bridge);
