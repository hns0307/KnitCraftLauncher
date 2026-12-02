import { shell } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { accountSecrets } from '../../main/account-secrets.js';
import { SkinService } from '../../services/skin/service.js';
import { SKIN_CHANNELS } from '../../shared/contracts/skin.js';
import { handleSkin } from '../../ipc/skin.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const skin = new SkinService({ directory: path.join(context.environment.userData, 'identity', 'skin'),
    secrets: accountSecrets, openExternal: url => shell.openExternal(url) });
  context.provide('skin', skin);
  context.onDispose(() => skin.close());
  for (const channel of SKIN_CHANNELS) context.handle(channel,
    (_event, input, trusted) => handleSkin(channel, input, trusted(), randomUUID(), skin));
}
