import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SkinService, type SkinSecretStorage } from '../../src/services/skin/service.js';
import { ROLE, ROOT } from './skin-provider.js';
import { scriptedSkinSite } from './scripted-skin-site.js';

/** Reopen a role across fresh service instances. No real site, user credentials or external browser. */
export async function checkSkinStorage(root: string, secrets: SkinSecretStorage): Promise<void> {
  const directory = path.join(root, 'skin-storage');
  const { transport, initial, changed, token, unbound, state } = scriptedSkinSite();
  const create = () => new SkinService({ directory, secrets, transport,
    async openExternal() { throw new Error('UNEXPECTED_BROWSER'); } });
  const password = randomUUID();
  const file = path.join(directory, 'skin-center.v1.json');
  const first = create();
  let accountId: string;
  try {
    const proposal = await first.discover('skin.example.org');
    assert.equal(proposal.provider.apiRoot, ROOT);
    const { providerId } = await first.addProvider(proposal.discoveryId);
    const login = await first.login({ providerId, username: 'fixture@example.org', password });
    assert.ok(login.state === 'select');
    const role = login.roles.find(item => item.gameName === ROLE.name);
    assert.ok(role);
    const account = await first.selectRole(login.loginId, role.uuid);
    accountId = account.accountId;
    assert.equal(account.uuid, role.uuid);
    assert.ok(account.ready);
  } finally { await first.close(); }
  const registry = await readFile(file, 'utf8');
  const saved = JSON.parse(registry) as { accounts: { encrypted: string }[] };
  assert.equal(saved.accounts.length, 1);
  const ciphertext = Buffer.from(saved.accounts[0]!.encrypted, 'base64');
  assert.ok(ciphertext.length > 16);
  for (const value of [token, unbound, password, 'fixture@example.org']) {
    assert.ok(!registry.includes(value) && !ciphertext.includes(value));
  }
  const original = 'data:image/png;base64,' + initial.toString('base64');
  const updated = 'data:image/png;base64,' + changed.toString('base64');
  const reopened = create();
  try {
    assert.equal((await reopened.preview(accountId)).skin, original);
    const receipt = await reopened.upload({ accountId, model: 'slim', png: changed });
    assert.equal(receipt.preview?.skin, updated);
  } finally { await reopened.close(); }
  const changedSession = create();
  try {
    assert.equal((await changedSession.preview(accountId)).skin, updated);
    const receipt = await changedSession.upload({ accountId, model: 'slim', png: initial });
    assert.equal(receipt.preview?.skin, original);
    assert.equal(state.writes, 2);
    assert.ok((await changedSession.logout(accountId)).revoked);
  } finally { await changedSession.close(); }
  const signedOut = create();
  try {
    const [account] = await signedOut.listAccounts();
    assert.equal(account?.accountId, accountId);
    assert.equal(account.ready, false);
    const cleared = JSON.parse(await readFile(file, 'utf8')) as { accounts: { encrypted: unknown }[] };
    assert.equal(cleared.accounts[0]?.encrypted, null);
  } finally { await signedOut.close(); }
}
