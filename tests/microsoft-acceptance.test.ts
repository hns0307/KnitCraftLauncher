import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { format } from 'node:util';
import { isProfileResult } from '../src/shared/contracts/profiles.js';
import { accountHost } from './helpers/account-host.js';
import { identity, PublicClientApplication, shell } from './helpers/account-desktop.js';

const microsoft = 'oucl.microsoft';
const begin = { kind: 'beginMicrosoft' } as const;

test('cancelling a stalled browser or MSAL step releases the plugin before the external call settles', async t => {
  const { host, online, snapshot, enable } = await accountHost(t);
  for (const step of ['getAuthCodeUrl', 'openExternal', 'acquireTokenByCode'] as const) {
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const wait = async () => { entered(); await blocked; };
    const stub = step === 'openExternal'
      ? t.mock.method(shell, step, async () => { await wait(); throw new Error('Late browser failure'); })
      : step === 'getAuthCodeUrl'
        ? t.mock.method(PublicClientApplication.prototype, step, async () => { await wait(); throw new Error('Late URL failure'); })
        : t.mock.method(PublicClientApplication.prototype, step, async () => {
          await wait();
          return { account: { homeAccountId: identity.homeAccountId }, accessToken: identity.accessToken };
        });
    const pending = online(begin);
    try {
      assert.equal(await Promise.race([started.then(() => 'started'), pending.then(() => 'finished')]), 'started');
      await assert.rejects(enable(microsoft, false), { block: 'busy' });
      await snapshot({ kind: 'cancelMicrosoft' });
      const result = await Promise.race([pending, delay(3000, undefined, { ref: false })]);
      assert.ok(result && !result.ok && result.error === 'CANCELLED', step);
      await enable(microsoft, false);
      assert.equal(host.service('microsoft'), undefined);
      await enable(microsoft, true);
    } finally {
      stub.mock.restore();
      release();
      await pending;
    }
    assert.deepEqual((await snapshot()).items, []);
  }
  assert.ok((await snapshot(begin)).items[0]?.ready);
});

test('pending authorization blocks plugin disable, accepts cancellation and releases the loopback listener', async t => {
  const { host, enable, invoke, online, snapshot } = await accountHost(t);
  for (const cancel of ['user', 'owner'] as const) {
    let opened!: () => void;
    const waiting = new Promise<void>(resolve => { opened = resolve; });
    const browser = t.mock.method(shell, 'openExternal', async () => { opened(); });
    const pending = online(begin);
    assert.equal(await Promise.race([waiting.then(() => 'opened'), pending.then(() => 'completed')]), 'opened');
    await assert.rejects(enable(microsoft, false), { block: 'busy' });
    const duplicate = await online(begin);
    assert.equal(duplicate.ok || duplicate.error, 'BUSY');
    if (cancel === 'user') assert.deepEqual((await snapshot({ kind: 'cancelMicrosoft' })).items, []);
    else host.ownerRevoked(1);
    const cancelled = await pending;
    assert.equal(cancelled.ok || cancelled.error, 'CANCELLED');
    assert.deepEqual((await snapshot()).items, []);
    browser.mock.restore();
  }

  await enable(microsoft, false);
  assert.equal(host.service('microsoft'), undefined);
  assert.deepEqual(await snapshot(), { kind: 'accounts', microsoftConfigured: false, items: [] });
  const unavailable = await online(begin);
  assert.equal(unavailable.ok || unavailable.error, 'UNCONFIGURED');
  const requestId = randomUUID();
  const account = await invoke('accounts:createOffline', {
    contractVersion: 1, requestId, payload: { displayName: 'Local', gameName: 'LocalPlayer' },
  });
  assert.ok(isProfileResult(account, requestId, 'accounts:createOffline') && account.ok && account.data.account.ready);
  await enable(microsoft, true);
  const signedIn = await snapshot(begin);
  assert.ok(signedIn.microsoftConfigured && signedIn.items[0]?.ready);
  assert.equal((await host.service('profiles')?.list())?.accounts[0]?.accountId, account.data.account.accountId);
});

test('Java ownership and a Java profile are independent requirements for a launch', async t => {
  const { host, game, snapshot } = await accountHost(t);
  const service = host.service('microsoft')!;
  game.owned = false;
  const [noLicense] = (await snapshot(begin)).items;
  assert.ok(noLicense && !noLicense.ready && noLicense.entitlement === 'none');
  assert.equal(noLicense.gameName, game.profile.name);
  const { accountId } = noLicense;
  const resolve = () => service.resolveLaunch(accountId, new AbortController().signal);
  await assert.rejects(resolve(), { code: 'NO_LICENSE' });
  game.owned = true;
  game.missing = true;
  const refresh = { kind: 'refreshMicrosoft', accountId } as const;
  const [missing] = (await snapshot(refresh)).items;
  assert.ok(missing && !missing.ready && missing.entitlement === 'owned');
  assert.equal(missing.uuid, undefined);
  assert.equal(missing.gameName, '');
  await assert.rejects(resolve(), { code: 'NO_PROFILE' });
  game.missing = false;
  const [recovered] = (await snapshot(refresh)).items;
  assert.ok(recovered?.ready && recovered.accountId === accountId);
  assert.equal((await resolve())?.uuid, recovered.uuid);
});

test('reopening decrypts the cache, expires a revoked grant and redacts provider failures', async t => {
  const logs: string[] = [];
  for (const method of ['debug', 'info', 'log', 'warn', 'error'] as const) {
    t.mock.method(console, method, (...args: unknown[]) => { logs.push(format(...args)); });
  }
  const { userData, game, host, snapshot, online, enable } = await accountHost(t);
  const signedIn = await snapshot(begin);
  const { accountId } = signedIn.items[0]!;
  const filename = path.join(userData, 'identity', 'microsoft', 'microsoft-v1.json');
  const saved = await readFile(filename, 'utf8');
  const { items: [{ sealed }] } = JSON.parse(saved) as { items: [{ sealed: string }] };
  const reopen = async () => { await enable(microsoft, false); await enable(microsoft, true); };
  await reopen();
  const refresh = { kind: 'refreshMicrosoft', accountId } as const;
  const refreshed = await snapshot(refresh);
  assert.deepEqual(refreshed, signedIn);
  t.mock.method(PublicClientApplication.prototype, 'acquireTokenSilent', async () => {
    throw Object.assign(new Error(identity.cache + identity.accessToken), { errorCode: 'invalid_grant' });
  }, { times: 1 });
  const revoked = await online(refresh);
  assert.equal(revoked.ok || revoked.error, 'REAUTH');
  await reopen();
  const [account] = (await snapshot()).items;
  assert.ok(account?.entitlement === 'reauth' && !account.ready);
  assert.equal(await host.service('microsoft')?.epoch(accountId), undefined);
  assert.deepEqual(await snapshot(begin), signedIn);
  for (const secret of [...Object.values(identity), game.token]) {
    for (const evidence of [saved, Buffer.from(sealed, 'base64').toString(), JSON.stringify([signedIn, refreshed, revoked, host.snapshot()]), ...logs]) {
      assert.ok(!evidence.includes(secret), 'Private credential exposed');
    }
  }
  const removed = await snapshot({ kind: 'removeMicrosoft', accountId });
  assert.deepEqual(removed.items, []);
  await reopen();
  assert.deepEqual((await snapshot()).items, []);
});

test('damaged ciphertext is rejected before silent refresh can use it', async t => {
  const { userData, snapshot, online, enable } = await accountHost(t);
  const { accountId } = (await snapshot(begin)).items[0]!;
  await enable(microsoft, false);
  const filename = path.join(userData, 'identity', 'microsoft', 'microsoft-v1.json');
  const saved = JSON.parse(await readFile(filename, 'utf8')) as { items: [{ sealed: string }] };
  const bytes = Buffer.from(saved.items[0].sealed, 'base64');
  bytes[0] = bytes[0]! ^ 1;
  saved.items[0].sealed = bytes.toString('base64');
  await writeFile(filename, JSON.stringify(saved));
  await enable(microsoft, true);
  const silent = t.mock.method(PublicClientApplication.prototype, 'acquireTokenSilent');
  const result = await online({ kind: 'refreshMicrosoft', accountId });
  assert.equal(result.ok || result.error, 'STORAGE');
  assert.equal(silent.mock.callCount(), 0);
});
