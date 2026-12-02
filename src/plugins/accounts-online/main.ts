import { registerOnlineAccounts } from '../../main/online-accounts.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  context.onDispose(() => context.get('microsoft')?.cancelSignIn());
  registerOnlineAccounts(context.handle, () => context.get('microsoft'), async () =>
    (await context.get('skin')?.listAccounts() ?? []).map(item => ({
      accountId: item.accountId, kind: 'yggdrasil', gameName: item.gameName, displayName: item.providerName + ' · ' + item.gameName,
      uuid: item.uuid, ready: item.ready,
    })), () => context.environment.transport);
}
