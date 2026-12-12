import { app, BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { RootError, RootService } from '../../services/roots/service.js';
import { ROOTS_CHOOSE_CHANNEL, ROOTS_LIST_CHANNEL } from '../../shared/contracts/roots.js';
import { handleRoots } from '../../ipc/roots.js';
import { MESSAGES } from '../../shared/locales/messages.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const { userData, portableGameDirectory, hideBeforeDialog } = context.environment;
  const roots = new RootService(context.require('storage'), [app.getAppPath(), process.resourcesPath, userData], () => {
    const artifacts = context.get('artifacts');
    return artifacts ? artifacts.reserveRelocation() : () => {};
  }, context.environment.worker('entry.cjs'));
  if (portableGameDirectory) {
    try { await roots.ensureDefault(portableGameDirectory); }
    catch { console.warn(JSON.stringify({ level: 'warn', event: 'default-root-unavailable', code: 'ROOT_UNAVAILABLE' })); }
  }
  context.handle(ROOTS_LIST_CHANNEL, (_event, input, trusted) => handleRoots(input, trusted(), randomUUID(), () => roots.list()));
  context.handle(ROOTS_CHOOSE_CHANNEL, (event, input, trusted) => handleRoots(input, trusted(), randomUUID(), async () => {
    return roots.choose(async relocating => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      if (!owner || !trusted()) throw new RootError('INVALID_SENDER');
      await hideBeforeDialog(event.sender.id);
      if (!trusted()) throw new RootError('INVALID_SENDER');
      const result = await dialog.showOpenDialog(owner, { title: relocating ? MESSAGES.relocateStorage : MESSAGES.storageTitle,
        properties: relocating ? ['openDirectory'] : ['openDirectory', 'createDirectory'] });
      if (!trusted()) throw new RootError('INVALID_SENDER');
      return result.canceled ? undefined : result.filePaths[0];
    }, portableGameDirectory, trusted);
  }));
}
