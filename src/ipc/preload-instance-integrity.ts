import type { PreloadTransport } from './plugin-bridges.js';
import { INTEGRITY_CHANNEL, INTEGRITY_TIMEOUT_MS, integrityFailure, isIntegrityQuery, isIntegrityResult } from '../shared/contracts/instance-integrity.js';
import type { IntegrityBridge, IntegrityRequest, IntegrityResult } from '../shared/contracts/instance-integrity.js';

/** Exposes only an explicitly requested, bounded local inspection. */
export function createIntegrityBridge(ipc: PreloadTransport): IntegrityBridge {
  return { async checkInstanceIntegrity(query) {
    const requestId = crypto.randomUUID();
    if (!isIntegrityQuery(query)) return integrityFailure(requestId, 'INVALID_ARGUMENT');
    const request: IntegrityRequest = { contractVersion: 1, requestId, payload: { ...query } };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<IntegrityResult>(resolve => {
        timer = setTimeout(() => { resolve(integrityFailure(requestId, 'TIMEOUT')); }, INTEGRITY_TIMEOUT_MS);
      });
      const result: unknown = await Promise.race([ipc.invoke(INTEGRITY_CHANNEL, request), deadline]);
      return isIntegrityResult(result, request) ? result : integrityFailure(requestId, 'UNAVAILABLE');
    } catch { return integrityFailure(requestId, 'UNAVAILABLE'); }
    finally { clearTimeout(timer); }
  } };
}
