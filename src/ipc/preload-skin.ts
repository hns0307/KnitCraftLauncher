import type { PreloadTransport } from './plugin-bridges.js';
import { isSkinPayload, isSkinResult, skinFailure } from '../shared/contracts/skin.js';
import type { SkinBridge, SkinChannel, SkinPayload, SkinResult } from '../shared/contracts/skin.js';

async function invoke<C extends SkinChannel>(ipcRenderer: PreloadTransport, channel: C, payload: SkinPayload[C]): Promise<SkinResult<C>> {
  const requestId = globalThis.crypto.randomUUID();
  if (!isSkinPayload(payload, channel)) return skinFailure(requestId, 'INVALID_ARGUMENT', requestId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result: unknown = await Promise.race([
      ipcRenderer.invoke(channel, { contractVersion: 1, requestId, payload }),
      new Promise(resolve => { timer = setTimeout(() => resolve(skinFailure(requestId, 'TIMEOUT', requestId)), 70_000); }),
    ]);
    return isSkinResult(result, requestId, channel) ? result : skinFailure(requestId, 'UNAVAILABLE', requestId);
  } catch { return skinFailure(requestId, 'UNAVAILABLE', requestId); }
  finally { clearTimeout(timer); }
}

/** Exposes only the skin operations that own validated provider or role IDs. */
export function createSkinBridge(ipcRenderer: PreloadTransport): SkinBridge {
  return {
    skinList: () => invoke(ipcRenderer, 'skin:list', {}),
    skinDiscover: url => invoke(ipcRenderer, 'skin:discover', { url }),
    skinAddProvider: discoveryId => invoke(ipcRenderer, 'skin:addProvider', { discoveryId }),
    skinRemoveProvider: providerId => invoke(ipcRenderer, 'skin:removeProvider', { providerId }),
    skinLogin: input => invoke(ipcRenderer, 'skin:login', input),
    skinSelectRole: (loginId, roleUuid) => invoke(ipcRenderer, 'skin:selectRole', { loginId, roleUuid }),
    skinCancelLogin: loginId => invoke(ipcRenderer, 'skin:cancelLogin', { loginId }),
    skinLogout: accountId => invoke(ipcRenderer, 'skin:logout', { accountId }),
    skinPreview: accountId => invoke(ipcRenderer, 'skin:preview', { accountId }),
    skinUpload: input => invoke(ipcRenderer, 'skin:upload', input),
    skinOpenSite: providerId => invoke(ipcRenderer, 'skin:openSite', { providerId }),
  };
}
