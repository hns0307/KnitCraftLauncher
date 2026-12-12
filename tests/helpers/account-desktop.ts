import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { get } from 'node:http';
import type { SecretAdapter } from '../../src/services/auth/secret-adapter.js';

/** An ephemeral test key, shared only across reopens in the current process. */
export function accountVault(): SecretAdapter {
  const key = randomBytes(32);
  return {
    async encrypt(input) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      return Buffer.concat([nonce, cipher.update(input), cipher.final(), cipher.getAuthTag()]);
    },
    async decrypt(bytes) {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString();
    },
  };
}

const vault = accountVault();
export const safeStorage = {
  async isAsyncEncryptionAvailable() { return true; },
  getSelectedStorageBackend: () => 'test',
  encryptStringAsync: vault.encrypt,
  async decryptStringAsync(bytes: Buffer) { return { result: await vault.decrypt(bytes) }; },
};
export const BrowserWindow = {};
export const dialog = {};
export const nativeImage = {};

export const identity = {
  homeAccountId: randomUUID(), accessToken: randomUUID(), cache: randomUUID(), code: randomUUID(),
};
const authorize = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize';

/** No browser or external network. A test code may go only to the launcher's loopback port. */
export const shell = {
  async openExternal(href: string) {
    const url = new URL(href);
    assert.equal(url.origin + url.pathname, authorize);
    const callback = new URL(url.searchParams.get('redirect_uri')!);
    assert.equal(callback.origin, 'http://localhost:' + callback.port);
    assert.equal(callback.pathname, '/oauth/callback');
    const path = callback.pathname + '?' + new URLSearchParams({ state: url.searchParams.get('state')!, code: identity.code });
    await new Promise<void>((resolve, reject) => {
      get({ hostname: '127.0.0.1', port: callback.port, path, headers: { host: callback.host },
        agent: false, signal: AbortSignal.timeout(5000) }, response => {
        response.resume();
        if (response.statusCode === 200) resolve();
        else reject(new Error('Loopback callback rejected'));
      }).on('error', reject);
    });
  },
};

/** Only the MSAL boundary is scripted. OUCL owns the listener, state, verifier and cancellation. */
export class PublicClientApplication {
  private challenge = '';
  private redirect = '';
  private cached = false;

  async getAuthCodeUrl(input: { redirectUri: string; state: string; codeChallenge: string; codeChallengeMethod: string }) {
    assert.equal(input.codeChallengeMethod, 'S256');
    assert.match(input.state, /^[\w-]{43}$/);
    this.challenge = input.codeChallenge;
    this.redirect = input.redirectUri;
    return authorize + '?' + new URLSearchParams({ state: input.state, redirect_uri: input.redirectUri });
  }

  async acquireTokenByCode(input: { code: string; redirectUri: string; codeVerifier: string }) {
    assert.equal(input.code, identity.code);
    assert.equal(input.redirectUri, this.redirect);
    assert.equal(createHash('sha256').update(input.codeVerifier).digest('base64url'), this.challenge);
    return { account: { homeAccountId: identity.homeAccountId }, accessToken: identity.accessToken };
  }

  getTokenCache() {
    return {
      serialize: () => identity.cache,
      deserialize: (value: string) => { this.cached = value === identity.cache; },
      getAccountByHomeId: async (id: string) => this.cached && id === identity.homeAccountId ? { homeAccountId: id } : null,
    };
  }

  async acquireTokenSilent() {
    assert.ok(this.cached);
    return { account: { homeAccountId: identity.homeAccountId }, accessToken: identity.accessToken };
  }
}
