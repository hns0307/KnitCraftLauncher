import { exactObject, UUID_PATTERN } from '../shared/contracts/handshake.js';
import { catalogFailure, isCatalogQuery, isInstallRequirementsQuery } from '../shared/contracts/catalog.js';
import type { CatalogData, CatalogQuery, CatalogResult, InstallRequirements } from '../shared/contracts/catalog.js';
import { CatalogError } from '../services/catalog/transport.js';

/** Validates sender and DTO before official networking or cache access. */
async function handleVersionQuery<Q, T>(input: unknown, trusted: boolean, traceId: string,
  isQuery: (value: unknown) => value is Q, read: (query: Q) => Promise<T>): Promise<CatalogResult<T>> {
  const envelope = exactObject(input, ['contractVersion', 'requestId', 'payload']);
  const id = envelope && typeof input.requestId === 'string' && UUID_PATTERN.test(input.requestId) ? input.requestId : undefined;
  if (!trusted) return catalogFailure(id ?? traceId, 'INVALID_SENDER', traceId);
  if (!envelope || !id || !isQuery(input.payload)) return catalogFailure(id ?? traceId, 'INVALID_ARGUMENT', traceId);
  if (typeof input.contractVersion === 'number' && input.contractVersion > 1) return catalogFailure(id, 'UNSUPPORTED_CONTRACT', traceId);
  if (input.contractVersion !== 1) return catalogFailure(id, 'INVALID_ARGUMENT', traceId);
  try { return { contractVersion: 1, requestId: id, ok: true, data: await read(input.payload) }; }
  catch (error) { return catalogFailure(id, error instanceof CatalogError ? error.code : 'CATALOG_UNAVAILABLE', traceId); }
}

/** Lists a page of the official catalog for a trusted renderer. */
export function handleCatalog(input: unknown, trusted: boolean, traceId: string, list: (query: CatalogQuery) => Promise<CatalogData>): Promise<CatalogResult> {
  return handleVersionQuery(input, trusted, traceId, isCatalogQuery, list);
}

/** Reads the selected version's official Java requirements for a trusted renderer. */
export function handleInstallRequirements(input: unknown, trusted: boolean, traceId: string,
  inspect: (id: string) => Promise<InstallRequirements>): Promise<CatalogResult<InstallRequirements>> {
  return handleVersionQuery(input, trusted, traceId, isInstallRequirementsQuery, query => inspect(query.mcVersionId));
}
