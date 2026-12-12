import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { IntegrityQuery, IntegrityReport } from '../../shared/contracts/instance-integrity.js';
import { InstanceContractError } from '../../shared/contracts/instances.js';
import { blocksInstanceWrite } from '../launch/occupancy.js';
import { guardDirectory, hasCode } from '../storage/files.js';
import type { StorageClient } from '../workers/storage-client.js';
import type { HashPool } from '../workers/hash-pool.js';
import { restoreInstallMetadata } from './installer.js';
import { instanceGameLayout } from './instance-files.js';
import { inspectVanillaFiles } from './integrity-files.js';

type InspectionStorage = Pick<StorageClient, 'readInstallation' | 'readInstances' | 'readInstance' | 'readGameSessions' | 'get'>;

async function snapshot(storage: InspectionStorage, query: IntegrityQuery) {
  const { rootId, instanceId, expectedRevision } = query;
  const root = await storage.readInstallation();
  if (root?.data.rootId.toLowerCase() !== rootId) throw new InstanceContractError('ROOT_UNAVAILABLE');
  const index = await storage.readInstances();
  const summary = index?.data.items.find(item => item.instanceId === instanceId);
  if (summary?.rootId !== rootId) throw new InstanceContractError('OUT_OF_SCOPE');
  const record = await storage.readInstance(instanceId);
  if (!record || record.data.summary.instanceId !== instanceId || record.data.summary.rootId !== rootId) {
    throw new InstanceContractError('OUT_OF_SCOPE');
  }
  if (record.revision !== expectedRevision || summary.revision !== expectedRevision || record.data.phase !== 'ready'
    || !isDeepStrictEqual(summary, record.data.summary)) throw new InstanceContractError('REVISION_CONFLICT');
  if ((record.data.loader && record.data.loader.kind !== 'vanilla') || record.data.metadata?.loader) {
    throw new InstanceContractError('VERSION_UNSUPPORTED');
  }
  const sessions = await storage.readGameSessions();
  if (await blocksInstanceWrite(sessions?.data, storage, rootId, instanceId)) throw new InstanceContractError('INSTANCE_BUSY');
  return { root, record };
}

/** Read-only observation of the same lease honored by launch, Mod commits and resource imports. */
export async function requireIdleGameDirectory(directory: string): Promise<void> {
  try {
    const game = await guardDirectory(directory);
    await lstat(path.join(game, 'oucl.session.lock'));
  } catch (error) {
    // A missing game directory is itself reportable. Never create the directory or reclaim a foreign lock.
    if (hasCode(error, 'ENOENT')) return;
  }
  throw new InstanceContractError('INSTANCE_BUSY');
}

/** Binds a report to a registered, ready vanilla installation before and after its asynchronous reads. */
export async function checkInstalledVanilla(storage: InspectionStorage, query: IntegrityQuery,
  hashes: Pick<HashPool, 'hash'>, signal: AbortSignal): Promise<IntegrityReport> {
  signal.throwIfAborted();
  const { root, record } = await snapshot(storage, query);
  signal.throwIfAborted();
  try { await guardDirectory(root.data.dataDirectory); }
  catch { throw new InstanceContractError('ROOT_UNAVAILABLE'); }
  let prepared, layout;
  try {
    prepared = restoreInstallMetadata(record.data);
    layout = instanceGameLayout(root.data.dataDirectory, record.data.summary, prepared);
  } catch { throw new InstanceContractError('NEEDS_RECOVERY'); }
  await requireIdleGameDirectory(layout.gameDirectory);
  const report = await inspectVanillaFiles(record, prepared, layout, hashes, signal);
  const current = await snapshot(storage, query);
  if (!isDeepStrictEqual(current.root, root)) throw new InstanceContractError('ROOT_UNAVAILABLE');
  if (!isDeepStrictEqual(current.record, record)) throw new InstanceContractError('REVISION_CONFLICT');
  await requireIdleGameDirectory(layout.gameDirectory);
  signal.throwIfAborted();
  return report;
}
