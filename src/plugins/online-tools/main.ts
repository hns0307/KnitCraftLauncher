import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { ONLINE_TOOLS_CHANNELS, onlineToolFailure } from '../../shared/contracts/online-tools.js';
import { OnlineToolsAdapter } from '../../ipc/online-tools.js';
import { createElectronOnlineToolService } from '../../main/online-tools.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const adapters = new Map<number, OnlineToolsAdapter>();
  const revoke = (id: number): void => {
    const adapter = adapters.get(id);
    adapters.delete(id);
    void adapter?.dispose().catch(() => { console.warn('TOOL_CLEANUP_FAILED'); });
  };
  context.onOwnerRevoked(revoke);
  context.onWindowHidden(revoke);
  context.onDispose(async () => { await Promise.allSettled([...adapters.values()].map(adapter => adapter.dispose())); adapters.clear(); });
  context.onDispose(context.environment.registerDialogGuard(async id => {
    const adapter = adapters.get(id);
    if (adapter) await adapter.handle('tools:close', { contractVersion: 1, requestId: randomUUID(), payload: {} }, () => true, randomUUID());
  }));
  for (const channel of ONLINE_TOOLS_CHANNELS) context.handle(channel, (event, input, trusted) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const trace = randomUUID();
    if (!owner || !trusted()) return onlineToolFailure(trace, 'INVALID_SENDER', trace);
    const id = event.sender.id;
    let adapter = adapters.get(id);
    if (!adapter) {
      adapter = new OnlineToolsAdapter(createElectronOnlineToolService(owner));
      adapters.set(id, adapter);
    }
    return adapter.handle(channel, input, trusted, trace);
  });
}
