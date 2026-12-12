import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createExecution } from '../../core/task/machine.js';
import { UUID_PATTERN } from '../../shared/contracts/handshake.js';
import type { InstanceRecord, InstanceSummary } from '../storage/instance-records.js';
import type { StoredTask } from '../storage/tasks.js';
import type { StorageClient } from '../workers/storage-client.js';
import { InstallerError } from './installer-error.js';

/** Stable, separate internal UUIDs bind one instance and its consumers to a durable task identity. */
export function installIdentity(namespace: string, name: string): string {
  if (!UUID_PATTERN.test(namespace)) throw new InstallerError('NEEDS_RECOVERY');
  const hash = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex')).update(name).digest(); hash[6] = (hash[6]! & 15) | 80; hash[8] = (hash[8]! & 63) | 128;
  const hex = hash.subarray(0, 16).toString('hex'); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type Repository = Pick<StorageClient, 'readInstances' | 'readInstance' | 'get' | 'update' | 'writeInstance' | 'writeInstances'>;

/** A receipt alone preserves identity, but cannot authorize a new reservation or executor. */
export async function reconcileBareReceipt(storage: Repository, task: StoredTask): Promise<void> {
  const instanceId = installIdentity(task.taskId, 'instance');
  const index = await storage.readInstances();
  if (task.kind !== 'install' || index?.data.items.some(item => item.taskId === task.taskId || item.instanceId === instanceId)) {
    throw new InstallerError('NEEDS_RECOVERY');
  }
  const { execution } = task;
  if (execution.state === 'queued') {
    await storage.update(task.ownerId, task.taskId, execution.revision, { ...execution, state: 'needsRecovery', revision: execution.revision + 1 });
  } else if (!['failed', 'cancelled', 'needsRecovery'].includes(execution.state)) {
    throw new InstallerError('NEEDS_RECOVERY');
  }
}

// The installer must persist start before any execution. Older versions may already
// have marked an empty reservation needsRecovery without advancing its queued task.
function unstarted(record: InstanceRecord, task: StoredTask): boolean {
  const initial = createExecution();
  return (record.phase === 'reserved' && record.summary.revision === 1 || record.phase === 'needsRecovery' && record.summary.revision > 1)
    && record.summary.instanceId === installIdentity(task.taskId, 'instance')
    && !record.metadata && !record.objects && !record.receipts && !record.modCommitId
    && (isDeepStrictEqual(task.execution, initial)
      || isDeepStrictEqual(task.execution, { ...initial, state: 'cancelled', revision: initial.revision + 1 }));
}

/** Reconcile only after excluding live owners. Never start work from a saved receipt. */
export async function reconcileInactiveInstall(storage: Repository, record: InstanceRecord, task: StoredTask): Promise<InstanceSummary> {
  const { summary, phase } = record;
  if (task.kind !== 'install' || task.ownerId !== summary.rootId || task.taskId !== summary.taskId) throw new InstallerError('NEEDS_RECOVERY');
  const execution = task.execution;
  if (phase === 'ready' && execution.state === 'completed'
    || (phase === 'failed' || phase === 'cancelled' || phase === 'needsRecovery') && execution.state === phase) return summary;

  if (record.modCommitId) throw new InstallerError('NEEDS_RECOVERY');
  const target = unstarted(record, task) ? 'cancelled' : 'needsRecovery';
  // There is no worker to clean up an unstarted reservation. A single task CAS
  // leaves no transient cancelling state. If interrupted, the next open finishes
  // the private record and the index without claiming a new attempt.
  if (execution.state !== target) {
    await storage.update(task.ownerId, task.taskId, execution.revision, { ...execution, state: target, revision: execution.revision + 1 });
  }
  if (phase === target) return summary;
  const updated = await storage.writeInstance(summary.instanceId, summary.revision, {
    ...record, phase: target, summary: { ...summary, state: target, revision: summary.revision + 1 },
  });
  return updated.data.summary;
}

/** Verify each authoritative record before replacing the mirror once, in its original order. */
export async function reconcileInstallIndex(storage: Repository): Promise<void> {
  const stored = await storage.readInstances();
  if (!stored) return;
  const items: InstanceSummary[] = [];
  const seen = new Set<string>();
  for (const summary of stored.data.items) {
    const row = await storage.readInstance(summary.instanceId);
    if (!row || row.revision !== row.data.summary.revision || row.data.summary.instanceId !== summary.instanceId
      || row.data.summary.rootId !== summary.rootId || row.data.summary.taskId !== summary.taskId || seen.has(summary.taskId)) {
      throw new InstallerError('NEEDS_RECOVERY');
    }
    seen.add(summary.taskId);
    const task = await storage.get(summary.rootId, summary.taskId);
    if (!task) throw new InstallerError('NEEDS_RECOVERY');
    items.push(await reconcileInactiveInstall(storage, row.data, task));
  }
  if (!isDeepStrictEqual(items, stored.data.items)) await storage.writeInstances(stored.revision, { items });
}
