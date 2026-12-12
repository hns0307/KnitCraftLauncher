import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { planOfflineLaunch } from '../src/core/launch/plan.js';
import center from '../src/plugins/skin-center/manifest.js';
import type { SkinTransport } from '../src/services/skin/http.js';
import { isProfileResult } from '../src/shared/contracts/profiles.js';
import { isSkinResult, SKIN_CHANNELS } from '../src/shared/contracts/skin.js';
import type { SkinChannel, SkinPayload } from '../src/shared/contracts/skin.js';
import { activeContributions } from '../src/ui/plugins/registry.js';
import type { RendererPlugin } from '../src/ui/plugins/contracts.js';
import { accountHost } from './helpers/account-host.js';
import { METADATA, OTHER, profileResponse, response, ROLE, ROOT, texturePng } from './helpers/skin-provider.js';
import { vanillaLaunchInput } from './helpers/vanilla-launch.js';
import { site, SkinService } from './helpers/skin-service.js';

const backend = 'oucl.skin';
const asData = (png: Buffer) => 'data:image/png;base64,' + png.toString('base64');

async function fixture(t: TestContext) {
  const initial = texturePng();
  const changed = texturePng(255);
  const unbound = randomUUID();
  const token = randomUUID();
  const state = { allowLogin: true, uploadStatus: 204, previewFailed: false, failAfterWrite: false, logoutStatus: 204,
    current: initial, attempts: 0, writes: 0, agent: '', cancelled: 0, wrongRole: false };
  const transport: SkinTransport = async (url, options) => {
    if (url.href === 'https://skin.example.org/') return response(200, undefined, { 'x-authlib-injector-api-location': ROOT });
    if (url.href === ROOT) return response(200, METADATA);
    if (url.href === 'https://cdn.example.org/verified.png') {
      assert.equal(options.headers?.authorization, undefined);
      return { status: 200, headers: new Headers({ 'content-type': 'image/png' }), body: state.current };
    }
    if (url.hostname === 'github.com') {
      assert.equal(options.headers?.authorization, undefined);
      state.agent = url.href;
      return response(200, { invalid: true });
    }
    assert.ok(url.href.startsWith(ROOT));
    switch (url.pathname.slice(new URL(ROOT).pathname.length)) {
      case 'authserver/authenticate': {
        const { clientToken, password } = JSON.parse(options.body!.toString());
        if (!state.allowLogin) return response(403, { error: password });
        return response(200, { accessToken: unbound, clientToken, availableProfiles: [ROLE, OTHER] });
      }
      case 'authserver/refresh': {
        const { accessToken, clientToken, selectedProfile } = JSON.parse(options.body!.toString());
        assert.equal(accessToken, unbound);
        assert.deepEqual(selectedProfile, ROLE);
        return response(200, { accessToken: token, clientToken, selectedProfile });
      }
      case 'authserver/validate':
        assert.equal(JSON.parse(options.body!.toString()).accessToken, token);
        return response(204);
      case 'authserver/invalidate': {
        const { accessToken } = JSON.parse(options.body!.toString());
        if (accessToken === unbound) state.cancelled++;
        else assert.equal(accessToken, token);
        return response(state.logoutStatus);
      }
      case 'sessionserver/session/minecraft/profile/' + ROLE.id:
        return state.previewFailed ? response(503) : response(200, state.wrongRole ? { ...profileResponse(), ...OTHER } : profileResponse());
      case 'api/user/profile/' + ROLE.id + '/skin': {
        assert.equal(options.method, 'PUT');
        assert.equal(options.headers?.authorization, 'Bearer ' + token);
        const png = [initial, changed].find(candidate => options.body?.includes(candidate));
        assert.ok(png);
        state.attempts++;
        if (state.uploadStatus !== 204) return response(state.uploadStatus, { error: token });
        state.current = png;
        state.previewFailed = state.failAfterWrite;
        state.writes++;
        return response(204);
      }
      default: throw new Error('Unexpected provider request');
    }
  };
  t.mock.method(site, 'send', transport);
  const app = await accountHost(t, { includeSkin: true });
  assert.ok(app.host.service('skin') instanceof SkinService);
  const password = randomUUID();
  async function request<C extends SkinChannel>(channel: C, payload: SkinPayload[C]) {
    const requestId = randomUUID();
    const result = await app.invoke(channel, { contractVersion: 1, requestId, payload });
    assert.ok(isSkinResult(result, requestId, channel));
    for (const secret of [unbound, token, password]) assert.ok(!JSON.stringify(result).includes(secret));
    return result;
  }
  async function success<C extends SkinChannel>(channel: C, payload: SkinPayload[C]) {
    const result = await request(channel, payload);
    assert.ok(result.ok, channel);
    return result.data;
  }
  const proposal = await success('skin:discover', { url: 'skin.example.org' });
  assert.equal(proposal.provider.apiRoot, ROOT);
  assert.deepEqual((await success('skin:list', {})).providers, []);
  const { providerId } = await success('skin:addProvider', { discoveryId: proposal.discoveryId });
  const credentials = { providerId, username: 'fixture@example.org', password };
  async function selectRole() {
    const login = await success('skin:login', credentials);
    assert.ok(login.state === 'select' && login.roles.length === 2);
    const role = login.roles.find(item => item.gameName === ROLE.name)!;
    return success('skin:selectRole', { loginId: login.loginId, roleUuid: role.uuid });
  }
  const directory = path.join(app.userData, 'identity', 'skin');
  const saved = () => readFile(path.join(directory, 'skin-center.v1.json'), 'utf8');
  return { ...app, token, credentials, request, success, selectRole, state, initial, changed, directory, saved };
}

test('rejected login, cancelled role selection and rejected uploads preserve the bound role and stored credentials', async t => {
  const { request, success, selectRole, state, credentials, changed, saved } = await fixture(t);
  const account = await selectRole();
  const { accountId } = account;
  const original = await saved();
  const before = await success('skin:preview', { accountId });
  state.allowLogin = false;
  const failed = await request('skin:login', credentials);
  assert.equal(failed.ok || failed.error.code, 'AUTH_FAILED');
  state.allowLogin = true;
  const pending = await success('skin:login', credentials);
  assert.ok(pending.state === 'select');
  await success('skin:cancelLogin', { loginId: pending.loginId });
  assert.equal(state.cancelled, 1);
  const expired = await request('skin:selectRole', { loginId: pending.loginId, roleUuid: pending.roles[0]!.uuid });
  assert.equal(expired.ok || expired.error.code, 'AUTH_EXPIRED');
  state.wrongRole = true;
  const mismatch = await request('skin:upload', { accountId, model: 'slim', png: changed });
  assert.equal(mismatch.ok || mismatch.error.code, 'INVALID_TEXTURE');
  assert.equal(state.attempts, 0);
  state.wrongRole = false;
  for (const [status, code] of [[403, 'UPLOAD_REJECTED'], [401, 'AUTH_EXPIRED'], [503, 'NETWORK_FAILED']] as const) {
    state.uploadStatus = status;
    const rejected = await request('skin:upload', { accountId, model: 'slim', png: changed });
    assert.equal(rejected.ok || rejected.error.code, code);
    assert.equal(await saved(), original);
    assert.deepEqual((await success('skin:list', {})).accounts, [account]);
    assert.deepEqual(await success('skin:preview', { accountId }), before);
  }
  assert.equal(state.attempts, 3);
  assert.equal(state.writes, 0);
});

test('a failed preview reload preserves the write receipt and a fresh plugin sees the uploaded skin without a retry', async t => {
  const { host, enable, selectRole, success, request, state, initial, changed, token, credentials, saved } = await fixture(t);
  const account = await selectRole();
  const { accountId } = account;
  const before = await success('skin:preview', { accountId });
  assert.equal(before.skin, asData(initial));
  state.failAfterWrite = true;
  assert.deepEqual(await success('skin:upload', { accountId, model: 'slim', png: changed }), { applied: true });
  assert.equal(state.writes, 1);
  const failed = await request('skin:preview', { accountId });
  assert.equal(failed.ok || failed.error.code, 'NETWORK_FAILED');
  await enable(backend, false);
  state.previewFailed = state.failAfterWrite = false;
  await enable(backend, true);
  assert.deepEqual((await success('skin:list', {})).accounts, [account]);
  assert.equal((await success('skin:preview', { accountId })).skin, asData(changed));
  assert.equal(state.attempts, 1);
  assert.equal(await host.service('skin')?.accountRevision(accountId), 1);
  const registry = await saved();
  for (const secret of [token, credentials.username, credentials.password]) assert.ok(!registry.includes(secret));
  const restored = await success('skin:upload', { accountId, model: 'slim', png: initial });
  assert.deepEqual(restored, { applied: true, preview: before });
  assert.equal(state.writes, 2);
  assert.deepEqual(await success('skin:logout', { accountId }), { revoked: true });
  await enable(backend, false);
  await enable(backend, true);
  assert.equal((await success('skin:list', {})).accounts[0]?.ready, false);
});

test('an unverified Authlib-Injector response cannot enter the cache or yield a launch identity', async t => {
  const { host, directory, selectRole, state } = await fixture(t);
  const { accountId } = await selectRole();
  const service = host.service('skin')!;
  await assert.rejects(service.resolveLaunch(accountId), { code: 'AGENT_UNAVAILABLE' });
  assert.equal(state.agent, 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/authlib-injector-1.2.8.jar');
  assert.deepEqual(await readdir(directory), ['skin-center.v1.json']);
});

// The normal test build excludes TSX. Load the real contribution without mounting React or initializing WebGL.
async function skinCenter(): Promise<RendererPlugin> {
  const source = path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd());
  const { build } = createRequire(path.join(source, 'package.json'))('esbuild') as typeof import('esbuild');
  const output = await build({ absWorkingDir: source, entryPoints: ['src/plugins/skin-center/renderer.tsx'],
    format: 'esm', bundle: true, platform: 'node', target: 'node24', write: false, external: ['skinview3d'] });
  const url = 'data:text/javascript;base64,' + Buffer.from(output.outputFiles[0]!.contents).toString('base64');
  return { manifest: center, entry: (await import(url)).default };
}

test('disabling skin hides its tool and accounts, leaves Microsoft available and permits later reauthorization', async t => {
  const { host, handlers, enable, snapshot, selectRole, state, success } = await fixture(t);
  const renderer = await skinCenter();
  const tabs = () => activeContributions([renderer], new Set(host.snapshot().plugins.filter(item => item.state === 'enabled').map(item => item.id)),
    new Set(host.capabilities())).filter(item => item.kind === 'tab');
  const microsoft = await snapshot({ kind: 'beginMicrosoft' });
  const account = await selectRole();
  assert.equal(tabs().length, 1);
  assert.equal((await snapshot()).items.find(item => item.kind === 'yggdrasil')?.accountId, account.accountId);
  const oldList = handlers.get('skin:list')!;
  await enable(backend, false);
  assert.ok(host.isEnabled(center.id));
  assert.deepEqual(tabs(), []);
  for (const channel of SKIN_CHANNELS) assert.ok(!handlers.has(channel));
  assert.deepEqual(await snapshot(), microsoft);
  const requestId = randomUUID();
  const stale = await oldList({} as Parameters<typeof oldList>[0], { contractVersion: 1, requestId, payload: {} });
  assert.ok(isSkinResult(stale, requestId, 'skin:list') && !stale.ok && stale.error.code === 'INVALID_SENDER');
  await enable(backend, true);
  assert.equal(tabs().length, 1);
  state.logoutStatus = 503;
  assert.deepEqual(await success('skin:logout', { accountId: account.accountId }), { revoked: false });
  assert.equal((await snapshot()).items.find(item => item.kind === 'yggdrasil')?.ready, false);
  assert.deepEqual(await selectRole(), account);
  await enable('oucl.microsoft', false);
  const remaining = await snapshot();
  assert.ok(!remaining.microsoftConfigured && remaining.items.length === 1);
  assert.equal(remaining.items[0]?.accountId, account.accountId);
});

test('an offline profile still produces a vanilla launch plan when the skin provider is disabled', async t => {
  const { enable, host, invoke } = await fixture(t);
  await enable(backend, false);
  const requestId = randomUUID();
  const created = await invoke('accounts:createOffline', {
    contractVersion: 1, requestId, payload: { displayName: 'Offline', gameName: 'OfflinePlayer' },
  });
  assert.ok(isProfileResult(created, requestId, 'accounts:createOffline') && created.ok);
  const account = (await host.service('profiles')!.list()).accounts[0]!;
  assert.equal(account.accountId, created.data.account.accountId);
  const plan = planOfflineLaunch({ ...vanillaLaunchInput(), account });
  assert.equal(plan.args[plan.args.indexOf('--username') + 1], account.gameName);
  assert.equal(plan.args[plan.args.indexOf('--uuid') + 1], account.uuid.replaceAll('-', ''));
  assert.equal(plan.args[plan.args.indexOf('--accessToken') + 1], '0');
  assert.ok(!plan.args.some(value => value.startsWith('-javaagent:') || value.includes('authlibinjector')));
});
