import { exactObject, UUID_PATTERN } from './handshake.js';
import type { AppError } from './handshake.js';
import type { MessageKey } from '../locales/messages.js';
import { LEGACY_JAVA_MAJOR } from './java-versions.js';

export const CATALOG_CHANNEL = 'versions:catalog' as const;
export const INSTALL_REQUIREMENTS_CHANNEL = 'versions:install-requirements' as const;
export const CATALOG_CAPABILITY = 'catalog.v1' as const;
export interface CatalogQuery { channel: 'release' | 'snapshot' | 'old'; limit: number; cursor?: string }
export interface CatalogItem { mcVersionId: string; type: 'release' | 'snapshot' | 'old_alpha' | 'old_beta'; releaseTime: string; status: 'verified' | 'candidate' | 'unsupported' }
export interface CatalogData { page: { items: CatalogItem[]; nextCursor?: string }; fetchedAt: string; cached: boolean }
export interface InstallRequirementsQuery { mcVersionId: string }
export type InstallRequirements = { javaMajor: number; source: 'official' }
  | { javaMajor: typeof LEGACY_JAVA_MAJOR; source: 'legacy-default' };
export type CatalogCode = AppError['code'] | 'CATALOG_UNAVAILABLE' | 'UNTRUSTED_MANIFEST';
export interface CatalogError extends Omit<AppError, 'code'> { code: CatalogCode }
export type CatalogResult<T = CatalogData> = { contractVersion: 1; requestId: string; ok: true; data: T }
  | { contractVersion: 1; requestId: string; ok: false; error: CatalogError };
export interface CatalogBridge {
  catalog(query: CatalogQuery): Promise<CatalogResult>;
  installRequirements(query: InstallRequirementsQuery): Promise<CatalogResult<InstallRequirements>>;
}
const ERRORS: Record<CatalogCode, { category: AppError['category']; key: MessageKey }> = {
  INVALID_ARGUMENT: { category: 'validation', key: 'invalidArgument' }, INVALID_SENDER: { category: 'permission', key: 'invalidSender' },
  UNSUPPORTED_CONTRACT: { category: 'validation', key: 'unsupportedContract' }, TIMEOUT: { category: 'system', key: 'timeout' }, UNAVAILABLE: { category: 'system', key: 'unavailable' },
  CATALOG_UNAVAILABLE: { category: 'network', key: 'catalogUnavailable' }, UNTRUSTED_MANIFEST: { category: 'network', key: 'untrustedManifest' },
};
/** Strict public query: no URLs, paths, raw metadata or arbitrary filters. */
export function isCatalogQuery(value: unknown): value is CatalogQuery {
  return exactObject(value, value && typeof value === 'object' && 'cursor' in value ? ['channel', 'limit', 'cursor'] : ['channel', 'limit'])
    && typeof value.channel === 'string' && ['release', 'snapshot', 'old'].includes(value.channel)
    && typeof value.limit === 'number' && Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 100
    && (!Object.hasOwn(value, 'cursor') || typeof value.cursor === 'string' && value.cursor.length >= 1 && value.cursor.length <= 512);
}
function isCatalogVersionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_.+ -]{1,160}$/.test(value) && value.trim() === value && !['.', '..'].includes(value);
}
/** Restricts the lookup to a single official version identity. */
export function isInstallRequirementsQuery(value: unknown): value is InstallRequirementsQuery {
  return exactObject(value, ['mcVersionId']) && isCatalogVersionId(value.mcVersionId);
}
/** Produces a bounded redacted error using the declared category/message mapping. */
export function catalogFailure(requestId: string, code: CatalogCode, traceId: string): Extract<CatalogResult, { ok: false }> {
  const expected = ERRORS[code];
  return { contractVersion: 1, requestId, ok: false, error: { code, category: expected.category, messageKey: expected.key,
    retryable: ['TIMEOUT', 'UNAVAILABLE', 'CATALOG_UNAVAILABLE'].includes(code), traceId } };
}
function isReply<T>(value: unknown, requestId: string, isData: (data: unknown) => data is T): value is CatalogResult<T> {
  if (!exactObject(value, ['contractVersion', 'requestId', 'ok', value && typeof value === 'object' && 'ok' in value && value.ok === true ? 'data' : 'error'])
    || value.contractVersion !== 1 || value.requestId !== requestId) return false;
  if (value.ok === false) {
    const error = value.error;
    if (!exactObject(error, ['category', 'code', 'messageKey', 'retryable', 'traceId']) || typeof error.code !== 'string' || !Object.hasOwn(ERRORS, error.code)) return false;
    const expected = catalogFailure(requestId, error.code as CatalogCode, requestId);
    return error.category === expected.error.category && error.messageKey === expected.error.messageKey && error.retryable === expected.error.retryable
      && typeof error.traceId === 'string' && UUID_PATTERN.test(error.traceId);
  }
  return value.ok === true && isData(value.data);
}
function iso(value: unknown): value is string { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)); }
function isCatalogData(data: unknown): data is CatalogData {
  if (!exactObject(data, ['page', 'fetchedAt', 'cached']) || !iso(data.fetchedAt) || typeof data.cached !== 'boolean'
    || !exactObject(data.page, data.page && typeof data.page === 'object' && 'nextCursor' in data.page ? ['items', 'nextCursor'] : ['items'])
    || !Array.isArray(data.page.items) || data.page.items.length > 100
    || Object.hasOwn(data.page, 'nextCursor') && (typeof data.page.nextCursor !== 'string' || data.page.nextCursor.length < 1 || data.page.nextCursor.length > 512)) return false;
  const seen = new Set<string>();
  return data.page.items.every((item: unknown) => {
    if (!exactObject(item, ['mcVersionId', 'type', 'releaseTime', 'status']) || !isCatalogVersionId(item.mcVersionId) || seen.has(item.mcVersionId)
      || typeof item.type !== 'string' || !['release', 'snapshot', 'old_alpha', 'old_beta'].includes(item.type)
      || typeof item.status !== 'string' || !['verified', 'candidate', 'unsupported'].includes(item.status) || !iso(item.releaseTime)) return false;
    seen.add(item.mcVersionId); return true;
  });
}
/** Rejects extra fields and upstream URLs before results cross preload into the renderer. */
export function isCatalogResult(value: unknown, requestId: string): value is CatalogResult {
  return isReply(value, requestId, isCatalogData);
}
function isInstallRequirements(value: unknown): value is InstallRequirements {
  if (!exactObject(value, ['javaMajor', 'source'])) return false;
  if (value.source === 'legacy-default') return value.javaMajor === LEGACY_JAVA_MAJOR;
  return value.source === 'official' && typeof value.javaMajor === 'number'
    && Number.isSafeInteger(value.javaMajor) && value.javaMajor >= 1 && value.javaMajor <= 1000;
}
/** Accepts only correlated Java requirements and redacted catalog errors. */
export function isInstallRequirementsResult(value: unknown, requestId: string): value is CatalogResult<InstallRequirements> {
  return isReply(value, requestId, isInstallRequirements);
}
