import { BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { DESKTOP_APPEARANCE_CHANNELS } from '../../shared/contracts/desktop.js';
import { handleDesktop } from '../../ipc/desktop.js';
import { DesktopService } from '../../services/desktop/service.js';
import { ModrinthClient } from '../../services/resources/modrinth.js';
import { DesktopImages } from '../../main/desktop-images.js';
import { MESSAGES } from '../../shared/locales/messages.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const desktop = new DesktopService(context.require('storage'));
  context.provide('desktop', desktop);
  const images = new DesktopImages(new ModrinthClient(context.environment.transport));
  const selections = new Map<number, Promise<string>>();
  for (const channel of DESKTOP_APPEARANCE_CHANNELS) context.handle(channel, (event, input, trusted) =>
    handleDesktop(channel, input, trusted(), randomUUID(),
      channel !== 'desktop:chooseIcon' || context.isEnabled('oucl.appearance') ? desktop : undefined, async () => {
      const id = event.sender.id;
      const pending = selections.get(id);
      if (pending) return pending;
      const job = (async () => {
        const owner = BrowserWindow.fromWebContents(event.sender);
        if (!owner || !trusted()) throw new Error('INVALID_SENDER');
        await context.environment.hideBeforeDialog(id);
        if (!trusted()) throw new Error('INVALID_SENDER');
        const selected = await dialog.showOpenDialog(owner, { properties: ['openFile'],
          filters: [{ name: MESSAGES.uiCustomIcon, extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
        if (!trusted()) throw new Error('INVALID_SENDER');
        if (selected.canceled || !selected.filePaths[0]) return '';
        return DesktopImages.local(selected.filePaths[0]);
      })();
      selections.set(id, job);
      void job.finally(() => { selections.delete(id); }).catch(() => {});
      return job;
    }, id => images.icon(id)));
}
