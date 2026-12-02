import { randomUUID } from 'node:crypto';
import { FORUM_DRAFT_CHANNELS } from '../../shared/contracts/desktop.js';
import { handleDesktop } from '../../ipc/desktop.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const desktop = context.require('desktop');
  for (const channel of FORUM_DRAFT_CHANNELS) context.handle(channel, (_event, input, trusted) =>
    handleDesktop(channel, input, trusted(), randomUUID(), desktop), true);
}
