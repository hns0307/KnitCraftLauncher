import path from 'node:path';
import { createMultiplayerService, registerMultiplayerIpc } from '../../main/multiplayer.js';
import { PluginHostError } from '../../main/plugin-host.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new PluginHostError('incompatible');
  const { userData, packaged, hideBeforeDialog } = context.environment;
  const multiplayer = createMultiplayerService({
    dataDirectory: path.join(userData, 'multiplayer'),
    games: context.require('processes'),
    roomProcessPath: packaged('oucl-room-process.exe'),
    archiveWorkerPath: packaged('multiplayer-archive.cjs'),
  });
  context.onDispose(() => multiplayer.close());
  context.onWindowHidden(() => { void multiplayer.leave().catch(() => {}); });
  context.whileBusy(() => multiplayer.hasActiveRoom());
  registerMultiplayerIpc(multiplayer, context.handle, hideBeforeDialog);
}
