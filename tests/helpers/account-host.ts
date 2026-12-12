import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { IpcMainInvokeEvent } from 'electron';
import type { MainPlugin } from '../../src/main/plugin-host.js';
import { PluginHost } from '../../src/main/plugin-host.js';
import { openPluginSettings } from '../../src/main/plugin-settings.js';
import { TaskProviders } from '../../src/main/task-providers.js';
import storage from '../../src/plugins/storage/manifest.js';
import profiles from '../../src/plugins/profiles/manifest.js';
import microsoft from '../../src/plugins/microsoft/manifest.js';
import skin from '../../src/plugins/skin/manifest.js';
import center from '../../src/plugins/skin-center/manifest.js';
import accounts from '../../src/plugins/accounts-online/manifest.js';
import { isOnlineAccountsResult, ONLINE_ACCOUNTS_CHANNEL } from '../../src/shared/contracts/online-accounts.js';
import type { OnlineAccountsAction } from '../../src/shared/contracts/online-accounts.js';
import { temporaryDirectory } from './installation.js';

async function accountPlugins(includeSkin: boolean) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron' || specifier === '@azure/msal-node') {
        return { shortCircuit: true, url: new URL('./account-desktop.js', import.meta.url).href };
      }
      if (specifier === '../../services/skin/service.js' && context.parentURL === new URL('../../src/plugins/skin/main.js', import.meta.url).href) {
        return { shortCircuit: true, url: new URL('./skin-service.js', import.meta.url).href };
      }
      return next(specifier, context);
    },
  });
  try {
    const plugins: MainPlugin[] = [
      { manifest: storage, entry: (await import('../../src/plugins/storage/main.js')).default },
      { manifest: profiles, entry: (await import('../../src/plugins/profiles/main.js')).default },
      { manifest: microsoft, entry: (await import('../../src/plugins/microsoft/main.js')).default },
      { manifest: accounts, entry: (await import('../../src/plugins/accounts-online/main.js')).default },
    ];
    if (includeSkin) plugins.push({ manifest: skin, entry: (await import('../../src/plugins/skin/main.js')).default }, { manifest: center });
    return plugins;
  } finally { hooks.deregister(); }
}

/** Start the real account plugins with a private storage worker and a scripted game-service transport. */
export async function accountHost(t: TestContext, { includeSkin = false } = {}) {
  const stack = new AsyncDisposableStack();
  t.after(() => stack.disposeAsync());
  const userData = await temporaryDirectory(stack, 'oucl-account-host-');
  const plugins = await accountPlugins(includeSkin);
  const bundled = plugins.map(plugin => plugin.manifest.id);
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>();
  const game = { token: randomUUID(), profile: { id: randomUUID().replaceAll('-', ''), name: 'FixtureUser' },
    owned: true, missing: false };
  const host = new PluginHost({ id: 'standard', bundled, enabledByDefault: bundled, requiredCapabilities: [] }, plugins, {
    ...await openPluginSettings(userData, false),
    environment: {
      userData, metadata: path.join(userData, 'metadata'), microsoftClientId: randomUUID(),
      worker: () => fileURLToPath(new URL('../../src/services/workers/entry.js', import.meta.url)), packaged: name => name,
      tasks: new TaskProviders(() => undefined), onGamesIdle() {}, async hideBeforeDialog() {}, registerDialogGuard: () => () => {},
      async transport(input) {
        const url = new URL(String(input));
        if (url.hostname === 'user.auth.xboxlive.com' || url.hostname === 'xsts.auth.xboxlive.com') {
          return Response.json({ Token: randomUUID(), DisplayClaims: { xui: [{ uhs: '42' }] } });
        }
        assert.equal(url.origin, 'https://api.minecraftservices.com');
        switch (url.pathname) {
          case '/launcher/login': return Response.json({ access_token: game.token, expires_in: 600 });
          case '/entitlements/license': return Response.json({ items: game.owned ? [{ name: 'product_minecraft' }] : [] });
          case '/minecraft/profile': return game.missing ? new Response(null, { status: 404 }) : Response.json(game.profile);
          default: throw new Error('Unexpected game service request');
        }
      },
    },
    authorize: () => () => true,
    register(channel, handler) {
      assert.ok(!handlers.has(channel));
      handlers.set(channel, handler);
      return () => { handlers.delete(channel); };
    },
  });
  stack.defer(() => host.close());
  await host.start();
  for (const id of bundled) assert.ok(host.isEnabled(id), id);
  function invoke(channel: string, input: unknown) {
    const call = handlers.get(channel);
    assert.ok(call, channel);
    return call({} as IpcMainInvokeEvent, input);
  }
  async function online(action: OnlineAccountsAction) {
    const requestId = randomUUID();
    const result = await invoke(ONLINE_ACCOUNTS_CHANNEL, { contractVersion: 1, requestId, action });
    assert.ok(isOnlineAccountsResult(result, requestId));
    return result;
  }
  async function snapshot(action: OnlineAccountsAction = { kind: 'list' }) {
    const result = await online(action);
    assert.ok(result.ok && result.data.kind === 'accounts');
    return result.data;
  }
  const enable = (id: string, enabled: boolean) => host.configure({ kind: 'enable', id, enabled }, () => true);
  return { userData, host, game, handlers, invoke, online, snapshot, enable };
}
