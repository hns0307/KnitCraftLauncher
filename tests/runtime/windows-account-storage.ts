import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { accountSecrets } from '../../src/main/account-secrets.js';
import { MicrosoftAccounts } from '../../src/services/auth/microsoft-accounts.js';

/** Exercise production Electron safeStorage with isolated, synthetic data. There is no OAuth or API traffic. */
export async function checkWindowsAccountStorage(root: string): Promise<'verified' | 'not-windows'> {
  if (process.platform !== 'win32') return 'not-windows';
  const directory = path.join(root, 'account-storage');
  const account = { homeAccountId: randomUUID(), cache: randomUUID(), accessToken: randomUUID() };
  const clientId = randomUUID();
  const game = { accessToken: randomUUID(), expiresAt: Date.now() + 600_000, entitlement: 'owned' as const,
    profile: { uuid: randomUUID(), gameName: 'RuntimeTest' } };
  let refreshed = 0;
  const create = () => new MicrosoftAccounts(directory, accountSecrets, {
    configured: true, clientId, async signIn() { return account; },
    async refresh(previous) {
      assert.ok(previous.cache === account.cache && previous.homeAccountId === account.homeAccountId);
      refreshed++; return account;
    },
  }, { async exchange(token) { assert.ok(token === account.accessToken); return game; } });
  const first = create();
  try { await first.signIn(); } finally { first.close(); }
  const registry = await readFile(path.join(directory, 'microsoft-v1.json'), 'utf8');
  const data = JSON.parse(registry) as { items: { sealed: string }[] };
  assert.equal(data.items.length, 1);
  const sealed = Buffer.from(data.items[0]!.sealed, 'base64');
  assert.ok(sealed.length > 16);
  for (const value of [account.cache, account.homeAccountId, account.accessToken, game.accessToken]) {
    assert.ok(!registry.includes(value) && !sealed.includes(value));
  }
  const reopened = create();
  try {
    const [saved] = await reopened.list();
    assert.ok(saved?.ready);
    const launch = await reopened.resolveLaunch(saved.accountId, new AbortController().signal);
    assert.ok(launch?.accessToken === game.accessToken); assert.equal(refreshed, 1);
    await reopened.signOut(saved.accountId);
  } finally { reopened.close(); }
  const signedOut = create();
  try { assert.deepEqual(await signedOut.list(), []); } finally { signedOut.close(); }
  return 'verified';
}
