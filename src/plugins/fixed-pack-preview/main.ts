import { BrowserWindow, dialog } from 'electron';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { FixedPackPlugin } from '../../main/fixed-pack-plugin.js';
import { PluginHostError } from '../../main/plugin-host.js';
import type { PluginContext } from '../../main/plugin-host.js';
import { FixedPackReader } from '../../services/packs/fixed-reader.js';
import { FixedPackCoordinator } from '../../services/packs/coordinator.js';

export default function activate(context: PluginContext): void {
  const worker = context.environment.worker('fixed-pack.cjs');
  const preview = new FixedPackPlugin(() => {
    if (!existsSync(worker)) return undefined;
    const reader = new FixedPackReader(worker);
    return new FixedPackCoordinator((file, signal) => reader.preview(file, signal));
  }, (channel, handler) => {
    context.handle(channel, (event, input, trusted) => handler({
      input, senderId: event.sender.id, traceId: randomUUID(), trusted,
      choose: async signal => {
        const owner = BrowserWindow.fromWebContents(event.sender);
        if (!owner || !trusted()) throw new Error('INVALID_SENDER');
        await context.environment.hideBeforeDialog(event.sender.id);
        if (signal.aborted || !trusted()) throw new Error('INVALID_SENDER');
        const selection = await dialog.showOpenDialog(owner, { properties: ['openFile'],
          filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }] });
        return selection.canceled ? undefined : selection.filePaths[0];
      },
    }));
    // The host removes the handler immediately when it closes this activation.
    return () => {};
  });
  if (!preview.activate()) throw new PluginHostError('missing', 'oucl.fixed-pack-preview');
  context.onOwnerRevoked(id => preview.removeSender(id));
  context.onDispose(reason => {
    const draining = preview.deactivate();
    // A native picker is allowed to settle with its window during app quit.
    if (reason === 'shutdown') void draining.catch(() => {});
    else return draining;
  });
}
