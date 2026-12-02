import type { PreloadTransport } from './plugin-bridges.js';
import { desktopFailure, isDesktopPayload, isDesktopResult } from '../shared/contracts/desktop.js';
import type { DesktopBridge, DesktopChannel, DesktopPayloads, DesktopResult } from '../shared/contracts/desktop.js';
import { UUID_PATTERN } from '../shared/contracts/handshake.js';

async function request<C extends DesktopChannel>(ipcRenderer: PreloadTransport, c: C, payload: DesktopPayloads[C], requestId: string = globalThis.crypto.randomUUID(), timeoutMs = 8000): Promise<DesktopResult<C>> {
  if (!UUID_PATTERN.test(requestId) || !isDesktopPayload(payload, c)) return desktopFailure(globalThis.crypto.randomUUID(), 'INVALID_ARGUMENT', globalThis.crypto.randomUUID());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { const result: unknown = await Promise.race([ipcRenderer.invoke(c, { contractVersion: 1, requestId, payload }), new Promise(resolve => { timer = setTimeout(() => { resolve(desktopFailure(requestId, 'TIMEOUT', requestId)); }, timeoutMs); })]);
    return isDesktopResult(result, requestId, c) ? result : desktopFailure(requestId, 'UNAVAILABLE', requestId);
  } catch { return desktopFailure(requestId, 'UNAVAILABLE', requestId); } finally { clearTimeout(timer); }
}
/** Fixed methods only; callers cannot read paths, load remote images or invoke arbitrary channels. */
export function createDesktopBridge(ipcRenderer: PreloadTransport): Omit<DesktopBridge, 'saveForumDraft' | 'deleteForumDraft'> { return {
  getDesktop: () => request(ipcRenderer, 'desktop:get', {}), updateAppearance: (id, input) => request(ipcRenderer, 'desktop:appearance', input, id),
  chooseDesktopIcon: id => request(ipcRenderer, 'desktop:chooseIcon', {}, id, 130000), resourceIcon: projectId => request(ipcRenderer, 'desktop:resourceIcon', { projectId }, globalThis.crypto.randomUUID(), 60000),
}; }

/** Drafts are writable while the forum plugin owns the matching commands. */
export function createForumDraftBridge(ipcRenderer: PreloadTransport): Pick<DesktopBridge, 'saveForumDraft' | 'deleteForumDraft'> {
  return {
    saveForumDraft: (id, input) => request(ipcRenderer, 'desktop:saveDraft', input, id),
    deleteForumDraft: (id, input) => request(ipcRenderer, 'desktop:deleteDraft', input, id),
  };
}
