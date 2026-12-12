import { exactObject, UUID_PATTERN } from '../shared/contracts/handshake.js';
import { INTEGRITY_TIMEOUT_MS, integrityFailure, isIntegrityQuery, isIntegrityReport } from '../shared/contracts/instance-integrity.js';
import type { IntegrityCode, IntegrityQuery, IntegrityResult } from '../shared/contracts/instance-integrity.js';
import { InstanceContractError } from '../shared/contracts/instances.js';
import { WorkerError } from '../services/workers/protocol.js';
import { InstallerError } from '../services/install/installer-error.js';

type Reader = (query: IntegrityQuery, signal: AbortSignal) => Promise<unknown>;
interface ActiveInspection {
  sender: number;
  controller: AbortController;
  done: Promise<IntegrityResult>;
}

function failureCode(error: unknown): IntegrityCode {
  if (error instanceof WorkerError) {
    if (error.code === 'TIMEOUT') return 'TIMEOUT';
    if (error.code === 'INVALID_RECORD' || error.code === 'NEEDS_RECOVERY') return 'NEEDS_RECOVERY';
  }
  if (error instanceof InstallerError && error.code === 'ROOT_UNAVAILABLE') return error.code;
  if (error instanceof InstanceContractError) {
    switch (error.code) {
      case 'ROOT_UNAVAILABLE': case 'OUT_OF_SCOPE': case 'REVISION_CONFLICT': case 'VERSION_UNSUPPORTED':
      case 'INSTANCE_BUSY': case 'NEEDS_RECOVERY': return error.code;
    }
  }
  return 'UNAVAILABLE';
}

/** One inspection at a time. Expired reads keep their slot until all filesystem and worker activity ends. */
export class IntegrityAdapter {
  private active?: ActiveInspection;
  private closed = false;
  constructor(private readonly read: Reader) {}

  /** Reject untrusted callers and extra inputs before accessing any instance or filesystem data. */
  async handle(input: unknown, trusted: () => boolean, sender: number, traceId: string): Promise<IntegrityResult> {
    const envelope = exactObject(input, ['contractVersion', 'requestId', 'payload']);
    const id = envelope && typeof input.requestId === 'string' && UUID_PATTERN.test(input.requestId) ? input.requestId : traceId;
    const failure = (code: IntegrityCode) => integrityFailure(id, code, traceId);
    if (this.closed || !trusted()) return failure('INVALID_SENDER');
    if (!envelope || typeof input.requestId !== 'string' || !UUID_PATTERN.test(input.requestId) || !isIntegrityQuery(input.payload)) {
      return failure('INVALID_ARGUMENT');
    }
    if (input.contractVersion !== 1) return failure(typeof input.contractVersion === 'number' && input.contractVersion > 1
      ? 'UNSUPPORTED_CONTRACT' : 'INVALID_ARGUMENT');
    if (this.active) return failure('INSTANCE_BUSY');
    const { rootId, instanceId, expectedRevision } = input.payload;
    const query = { rootId: rootId.toLowerCase(), instanceId: instanceId.toLowerCase(), expectedRevision };
    const controller = new AbortController();
    const expired = () => controller.signal.aborted || this.closed || !trusted();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<IntegrityResult>(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(failure('TIMEOUT')); }, INTEGRITY_TIMEOUT_MS);
    });
    const done = Promise.resolve().then(async (): Promise<IntegrityResult> => {
      if (expired()) return failure('INVALID_SENDER');
      const data = await this.read(query, controller.signal);
      if (expired()) return failure('INVALID_SENDER');
      if (!isIntegrityReport(data, query)) return failure('UNAVAILABLE');
      return { contractVersion: 1, requestId: id, ok: true, data };
    }).catch(error => failure(expired() ? 'INVALID_SENDER' : failureCode(error)))
      .finally(() => { clearTimeout(timer); delete this.active; });
    this.active = { controller, done, sender };
    return Promise.race([done, deadline]);
  }

  /** Invalidate the originating document without affecting any other window. */
  removeSender(sender: number): void {
    if (this.active?.sender === sender) this.active.controller.abort();
  }

  /** A disabled plugin cannot publish late results or retain a hash worker. */
  async close(): Promise<void> {
    this.closed = true;
    this.active?.controller.abort();
    await this.active?.done;
  }
}
