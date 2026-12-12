import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { SkinTransport } from '../../src/services/skin/http.js';
import { METADATA, OTHER, profileResponse, response, ROLE, ROOT, texturePng } from './skin-provider.js';

/** Local-only responses, with distinct unbound and role-bound credentials and a signed preview. */
export function scriptedSkinSite() {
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
  return { transport, initial, changed, token, unbound, state };
}
