import { isRootsResult, ROOTS_CHOOSE_CHANNEL, ROOTS_LIST_CHANNEL, rootsFailure } from '../shared/contracts/roots.js';
import type { RootsData, RootsResult, RootSelection, RootSummary } from '../shared/contracts/roots.js';
import { UUID_PATTERN } from '../shared/contracts/handshake.js';
import { CATALOG_CHANNEL, catalogFailure, isCatalogQuery, isCatalogResult } from '../shared/contracts/catalog.js';
import type { CatalogQuery, CatalogResult } from '../shared/contracts/catalog.js';
import type { PreloadTransport } from './plugin-bridges.js';

async function rootRequest<T extends RootsData>(ipcRenderer: PreloadTransport, channel: string, kind: 'list' | 'choose', requestId: string, timeoutMs: number): Promise<RootsResult<T>> {
  if (!UUID_PATTERN.test(requestId)) return rootsFailure(globalThis.crypto.randomUUID(), 'INVALID_ARGUMENT', globalThis.crypto.randomUUID());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<RootsResult<T>>(resolve => { timer = setTimeout(() => { resolve(rootsFailure(requestId, 'TIMEOUT', requestId)); }, timeoutMs); });
    const reply: unknown = await Promise.race([ipcRenderer.invoke(channel, { contractVersion: 1, requestId, payload: {} }), timeout]);
    return isRootsResult(reply, requestId, kind) ? reply as RootsResult<T> : rootsFailure(requestId, 'UNAVAILABLE', requestId);
  } catch { return rootsFailure(requestId, 'UNAVAILABLE', requestId); }
  finally { clearTimeout(timer); }
}

export function createCatalogBridge(ipcRenderer: PreloadTransport) {
  return {
    async catalog(query: CatalogQuery): Promise<CatalogResult> {
      const requestId = globalThis.crypto.randomUUID();
      if (!isCatalogQuery(query)) return catalogFailure(requestId, 'INVALID_ARGUMENT', requestId);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<CatalogResult>(resolve => { timer = setTimeout(() => { resolve(catalogFailure(requestId, 'TIMEOUT', requestId)); }, 15000); });
        const reply: unknown = await Promise.race([ipcRenderer.invoke(CATALOG_CHANNEL, { contractVersion: 1, requestId, payload: query }), timeout]);
        return isCatalogResult(reply, requestId) ? reply : catalogFailure(requestId, 'UNAVAILABLE', requestId);
      } catch { return catalogFailure(requestId, 'UNAVAILABLE', requestId); } finally { clearTimeout(timer); }
    },
  };
}

export function createRootsBridge(ipcRenderer: PreloadTransport) {
  return {
    listRoots: () => rootRequest<{ items: RootSummary[] }>(ipcRenderer, ROOTS_LIST_CHANNEL, 'list', globalThis.crypto.randomUUID(), 3000),
    chooseRoot: (requestId: string) => rootRequest<RootSelection>(ipcRenderer, ROOTS_CHOOSE_CHANNEL, 'choose', requestId, 120000),
  };
}
