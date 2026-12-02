import type { PreloadTransport } from './plugin-bridges.js';
import { UUID_PATTERN } from '../shared/contracts/handshake.js';
import { isResourcePayload, isResourceResult, resourceFailure } from '../shared/contracts/resources.js';
import type { ResourceChannel, ResourcePayloads, ResourceResult, ResourcesBridge } from '../shared/contracts/resources.js';

async function request<C extends ResourceChannel>(ipcRenderer: PreloadTransport, channel: C, payload: ResourcePayloads[C], requestId: string, timeoutMs = 15000): Promise<ResourceResult<C>> {
  if (!UUID_PATTERN.test(requestId) || !isResourcePayload(payload, channel)) return resourceFailure(globalThis.crypto.randomUUID(), 'INVALID_ARGUMENT', globalThis.crypto.randomUUID());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply: unknown = await Promise.race([ipcRenderer.invoke(channel, { contractVersion: 1, requestId, payload }), new Promise(resolve => {
      timer = setTimeout(() => { resolve(resourceFailure(requestId, 'TIMEOUT', requestId)); }, timeoutMs);
    })]);
    return isResourceResult(reply, requestId, channel) ? reply : resourceFailure(requestId, 'UNAVAILABLE', requestId);
  } catch { return resourceFailure(requestId, 'UNAVAILABLE', requestId); } finally { clearTimeout(timer); }
}
/** Fixed resource methods; no arbitrary URL, path, channel or shell capability is exposed. */
export function createResourcesBridge(ipcRenderer: PreloadTransport): Omit<ResourcesBridge, 'searchResources' | 'resourceVersions'> {
  return { addResourceToInstance: input => request(ipcRenderer, 'resources:addToInstance', input, globalThis.crypto.randomUUID(), 120000),
    downloadResource: (id, input) => request(ipcRenderer, 'resources:download', input, id),
    resourceLibrary: () => request(ipcRenderer, 'resources:library', {}, globalThis.crypto.randomUUID(), 5000), openResourceLibrary: () => request(ipcRenderer, 'resources:open', {}, globalThis.crypto.randomUUID(), 5000) };
}

export function createResourceSearchBridge(ipcRenderer: PreloadTransport): Pick<ResourcesBridge, 'searchResources' | 'resourceVersions'> {
  return {
    searchResources: input => request(ipcRenderer, 'resources:search', input, globalThis.crypto.randomUUID()),
    resourceVersions: input => request(ipcRenderer, 'resources:versions', input, globalThis.crypto.randomUUID()),
  };
}
