import { BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../../shared/contracts/download-preferences.js';
import { PROFILE_CHANNELS, ProfileContractError } from '../../shared/contracts/profiles.js';
import { handleProfiles } from '../../ipc/profiles.js';
import { profileDispatcher } from '../../ipc/profiles-adapter.js';
import { ProfileService } from '../../services/launch/profiles.js';
import { MESSAGES } from '../../shared/locales/messages.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const profiles = new ProfileService(storage);
  context.onDispose(() => profiles.close());
  const settings = await storage.readSettings();
  let preferences = settings?.data.downloads ?? DEFAULT_DOWNLOAD_PREFERENCES;
  let revision = settings?.revision ?? 0;
  context.provide('profiles', profiles);
  context.provide('preferences', () => preferences.source === 'bmclapi' && !context.isEnabled('oucl.bmclapi')
    ? { ...preferences, source: 'official' } : preferences);

  const selections = new Map<string, Promise<string | undefined>>();
  const pending = new Set<string>();
  context.onOwnerRevoked(id => { for (const key of selections.keys()) if (key.startsWith(id + ':')) selections.delete(key); });
  for (const channel of PROFILE_CHANNELS) context.handle(channel, (event, input, trusted) =>
    handleProfiles(channel, input, trusted(), randomUUID(), (selected, payload, requestId) => {
      const dispatch = profileDispatcher(profiles, storage, async id => {
        const key = event.sender.id + ':' + id;
        const prior = selections.get(key);
        if (prior) return prior;
        if (pending.size >= 16) throw new ProfileContractError('UNAVAILABLE');
        while (selections.size >= 64) {
          const stale = [...selections.keys()].find(item => !pending.has(item));
          if (!stale) throw new ProfileContractError('UNAVAILABLE');
          selections.delete(stale);
        }
        const selection = (async () => {
          const owner = BrowserWindow.fromWebContents(event.sender);
          if (!owner || !trusted()) throw new ProfileContractError('INVALID_SENDER');
          await context.environment.hideBeforeDialog(event.sender.id);
          if (!trusted()) throw new ProfileContractError('INVALID_SENDER');
          const result = await dialog.showOpenDialog(owner, { title: MESSAGES.javaChoose, properties: ['openFile'],
            filters: [{ name: MESSAGES.javaExecutableLabel, extensions: ['exe'] }] });
          if (!trusted()) throw new ProfileContractError('INVALID_SENDER');
          return result.canceled ? undefined : result.filePaths[0];
        })();
        selections.set(key, selection);
        pending.add(key);
        void selection.finally(() => { pending.delete(key); }).catch(() => {});
        return selection;
      }, (next, nextRevision) => {
        if (nextRevision >= revision) { preferences = Object.freeze({ ...next }); revision = nextRevision; }
      });
      return dispatch(selected, payload, requestId);
    }));
}
