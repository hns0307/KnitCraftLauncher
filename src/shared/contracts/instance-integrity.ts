import { exactObject, UUID_PATTERN } from './handshake.js';
import { instanceFailure, isInstanceError } from './instances.js';
import type { InstanceError } from './instances.js';

export const INTEGRITY_CAPABILITY = 'instance-integrity.v1' as const;
export const INTEGRITY_CHANNEL = 'instances:integrity' as const;
export const INTEGRITY_TIMEOUT_MS = 120_000;
export const FINDING_LIMIT = 100;
// Instance records allow 100,000 objects and 200,000 views, plus at most three derived documents.
export const INTEGRITY_CHECK_LIMIT = 300_003;
const CODES = ['INVALID_SENDER', 'INVALID_ARGUMENT', 'UNSUPPORTED_CONTRACT', 'ROOT_UNAVAILABLE', 'OUT_OF_SCOPE',
  'REVISION_CONFLICT', 'VERSION_UNSUPPORTED', 'NEEDS_RECOVERY', 'INSTANCE_BUSY', 'TIMEOUT', 'UNAVAILABLE'] as const;
const ARTIFACT_AREAS = ['object', 'version', 'libraries', 'assets', 'resources'] as const;
const DOCUMENT_AREAS = ['manifest', 'versionJson', 'dependencyJson'] as const;
export type IntegrityCode = typeof CODES[number];
export interface IntegrityQuery { rootId: string; instanceId: string; expectedRevision: number }
export interface IntegrityRequest { contractVersion: 1; requestId: string; payload: IntegrityQuery }
export type IntegrityStatus = 'missing' | 'corrupt' | 'unknown';
export type IntegrityTarget = { area: typeof ARTIFACT_AREAS[number]; artifactId: string }
  | { area: typeof DOCUMENT_AREAS[number] };
export type IntegrityFinding = IntegrityTarget & { ordinal: number; status: IntegrityStatus };
export interface IntegrityReport {
  rootId: string; instanceId: string; revision: number;
  checked: number; missing: number; corrupt: number; unknown: number; findings: IntegrityFinding[];
}
export type IntegrityResult = { contractVersion: 1; requestId: string; ok: true; data: IntegrityReport }
  | { contractVersion: 1; requestId: string; ok: false; error: Omit<InstanceError, 'code'> & { code: IntegrityCode } };
export interface IntegrityBridge { checkInstanceIntegrity(query: IntegrityQuery): Promise<IntegrityResult> }

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && UUID_PATTERN.test(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Accepts only a revision-bound identity, never a path, URL, digest or operation. */
export function isIntegrityQuery(value: unknown): value is IntegrityQuery {
  return exactObject(value, ['rootId', 'instanceId', 'expectedRevision']) && uuid(value.rootId) && uuid(value.instanceId)
    && integer(value.expectedRevision) && value.expectedRevision > 0 && value.expectedRevision < Number.MAX_SAFE_INTEGER;
}

/** Uses the existing instance error categories and localized messages. */
export function integrityFailure(requestId: string, code: IntegrityCode, traceId = requestId): IntegrityResult {
  const failure = instanceFailure(requestId, code, traceId);
  if (failure.ok) throw new Error('INVALID_ERROR_RESULT');
  return { ...failure, error: { ...failure.error, code } };
}

function isFinding(value: unknown): value is IntegrityFinding {
  if (!record(value)) return false;
  const artifact = ARTIFACT_AREAS.some(area => area === value.area);
  return (artifact || DOCUMENT_AREAS.some(area => area === value.area))
    && exactObject(value, ['area', 'status', 'ordinal', ...(artifact ? ['artifactId'] : [])])
    && (!artifact || typeof value.artifactId === 'string' && /^sha1-[a-f0-9]{40}$/.test(value.artifactId))
    && (value.status === 'missing' || value.status === 'corrupt' || value.status === 'unknown') && integer(value.ordinal);
}

/** Validates the complete identity and the size, sequence and counts of the bounded sample. */
export function isIntegrityReport(value: unknown, query: IntegrityQuery): value is IntegrityReport {
  if (!isIntegrityQuery(query) || !exactObject(value, ['rootId', 'instanceId', 'revision', 'checked', 'missing', 'corrupt', 'unknown', 'findings'])
    || value.rootId !== query.rootId.toLowerCase() || value.instanceId !== query.instanceId.toLowerCase() || value.revision !== query.expectedRevision
    || !integer(value.checked) || value.checked < 1 || value.checked > INTEGRITY_CHECK_LIMIT
    || !integer(value.missing) || !integer(value.corrupt) || !integer(value.unknown) || !Array.isArray(value.findings)) return false;
  const problems = value.missing + value.corrupt + value.unknown;
  if (problems > value.checked || value.findings.length !== Math.min(problems, FINDING_LIMIT)) return false;
  let previous = 0;
  const remaining = { missing: value.missing, corrupt: value.corrupt, unknown: value.unknown };
  for (const finding of value.findings) {
    if (!isFinding(finding) || finding.ordinal <= previous || finding.ordinal > value.checked || --remaining[finding.status] < 0) return false;
    previous = finding.ordinal;
  }
  return true;
}

/** Correlates both the transport request and the selected instance snapshot. */
export function isIntegrityResult(value: unknown, request: IntegrityRequest): value is IntegrityResult {
  if (!exactObject(request, ['contractVersion', 'requestId', 'payload']) || request.contractVersion !== 1
    || !isIntegrityQuery(request.payload) || !record(value) || !exactObject(value, ['contractVersion', 'requestId', 'ok', value.ok === true ? 'data' : 'error'])
    || value.contractVersion !== 1 || value.requestId !== request.requestId || !uuid(request.requestId)) return false;
  if (value.ok === false) {
    const error = value.error;
    return isInstanceError(error) && CODES.some(code => code === error.code);
  }
  return value.ok === true && isIntegrityReport(value.data, request.payload);
}
