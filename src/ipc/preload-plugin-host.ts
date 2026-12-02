import { isPluginAction, isPluginReply, PLUGINS_CHANNEL, PLUGINS_TIMEOUT_MS } from '../shared/contracts/plugins.js';
import type { PluginAction, PluginReply } from '../shared/contracts/plugins.js';
import type { PreloadTransport } from './plugin-bridges.js';

/** The host controls bundled plugin settings. No raw channel or path reaches the renderer. */
export function createPluginHostBridge(ipc: PreloadTransport) {
  return async (action: PluginAction): Promise<PluginReply> => {
    const requestId = crypto.randomUUID();
    const failure = (error: Extract<PluginReply, { ok: false }>['error']): PluginReply =>
      ({ contractVersion: 1, requestId, ok: false, error });
    if (!isPluginAction(action)) return failure('INVALID_ARGUMENT');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<PluginReply>(resolve => { timer = setTimeout(() => resolve(failure('TIMEOUT')), PLUGINS_TIMEOUT_MS); });
      const reply: unknown = await Promise.race([ipc.invoke(PLUGINS_CHANNEL, { contractVersion: 1, requestId, action }), timeout]);
      return isPluginReply(reply, requestId) ? reply : failure('UNAVAILABLE');
    } catch { return failure('UNAVAILABLE'); }
    finally { clearTimeout(timer); }
  };
}
