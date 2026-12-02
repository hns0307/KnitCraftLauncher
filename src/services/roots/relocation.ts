import { createHash } from 'node:crypto';
import { lstat, readlink, rename, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import { guardDirectory, hasCode, readRegular, StorageError } from '../storage/files.js';
import type { Installation } from '../storage/installation.js';
import type { StorageClient } from '../workers/storage-client.js';
import { instanceGameLayout, viewTarget } from '../install/instance-files.js';
import { restoreInstallMetadata } from '../install/installer.js';
import { matchesLaunchProjection } from '../install/launch-inputs.js';
import { ObjectOwnerLease } from '../objects/owner-lease.js';

type LibraryRecords = Pick<StorageClient, 'readInstances' | 'readInstance' | 'readModTransaction'>;
interface LinkChange { file: string; previous: string; target: string; type: 'junction' | 'file' }

function mismatch(): never { throw new StorageError('INVALID_RECORD'); }
function samePath(left: string, right: string): boolean { return path.relative(left, right) === ''; }

async function linkTarget(file: string): Promise<string | undefined> {
  try { return path.resolve(path.dirname(file), await readlink(file)); }
  catch (error) { if (hasCode(error, 'ENOENT')) return undefined; throw error; }
}

function stagedLink(file: string): string {
  const id = createHash('sha256').update(path.basename(file)).digest('hex');
  return path.join(path.dirname(file), `.oucl-relocate-${id}`);
}

/** A pending sibling survives interruption between removing a verified old junction and publishing the new one. */
async function needsRepair(change: LinkChange): Promise<boolean> {
  await guardDirectory(path.dirname(change.file));
  const current = await linkTarget(change.file);
  if (current && samePath(current, change.target)) return false;
  const staged = await linkTarget(stagedLink(change.file));
  if (staged && !samePath(staged, change.target)) mismatch();
  if (current && !samePath(current, change.previous)) mismatch();
  return true;
}

/** Checks the entire selection before editing any links. All target names come from local installation receipts. */
export async function planRootRelocation(records: LibraryRecords, previous: Installation, directory: string): Promise<LinkChange[]> {
  const { rootId, dataDirectory } = previous;
  const namespace = await guardDirectory(path.join(directory, 'roots', rootId));
  const changes = new Map<string, LinkChange>();
  async function inspect(file: string, target: string, type: LinkChange['type']): Promise<void> {
    const change = { file, target, type, previous: path.join(dataDirectory, path.relative(directory, target)) };
    if (await needsRepair(change)) changes.set(file, change);
  }
  const index = await records.readInstances();
  const ready = index?.data.items.filter(item => item.rootId === rootId && item.state === 'ready') ?? [];
  if (!ready.length) return [];
  const game = await guardDirectory(path.join(namespace, '.minecraft'));
  const store = await guardDirectory(path.join(directory, 'store'));
  async function projection(area: 'assets' | 'libraries'): Promise<string> {
    const file = path.join(game, area);
    try { if (!(await lstat(file)).isSymbolicLink()) return await guardDirectory(file); }
    catch (error) { if (!hasCode(error, 'ENOENT')) throw error; }
    const target = await guardDirectory(path.join(store, 'views', rootId, area));
    await inspect(file, target, 'junction');
    return target;
  }
  const assets = await projection('assets');
  const libraries = await projection('libraries');
  for (const item of ready) {
    const record = await records.readInstance(item.instanceId);
    if (!record || record.data.phase !== 'ready' || record.data.summary.rootId !== rootId || record.data.summary.taskId !== item.taskId) mismatch();
    const layout = instanceGameLayout(directory, record.data.summary, restoreInstallMetadata(record.data));
    await guardDirectory(layout.versionDirectory);
    const body = await readRegular(layout.instanceJson);
    const transaction = record.data.modCommitId ? await records.readModTransaction(record.data.modCommitId) : undefined;
    if (!body || !matchesLaunchProjection(JSON.parse(body.toString('utf8')), record, transaction?.data)) mismatch();
    for (const receipt of record.data.receipts ?? []) {
      const object = record.data.objects?.[receipt.artifactId];
      if (!object) mismatch();
      const view = viewTarget({ layout, assets, libraries }, receipt);
      const file = path.join(view.directory, view.relative);
      const target = receipt.mode === 'copy' ? file : path.join(store, 'objects', 'sha256', object.digest.slice(0, 2), object.digest);
      await guardDirectory(path.dirname(target));
      const info = await lstat(target);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== object.size || (receipt.mode === 'copy' && info.nlink !== 1)) mismatch();
      if (receipt.mode === 'symlink') await inspect(file, target, 'file');
    }
  }
  return [...changes.values()];
}

/** Rebinds only a recorded link to its corresponding object or view under the selected root. */
export async function repairRootLinks(directory: string, changes: readonly LinkChange[]): Promise<void> {
  if (!changes.length) return;
  const owner = await ObjectOwnerLease.acquire(path.join(directory, 'store'));
  try {
    for (const change of changes) {
      await owner.verify();
      if (!await needsRepair(change)) continue;
      const staged = stagedLink(change.file);
      if (!await linkTarget(staged)) await symlink(change.target, staged, change.type);
      if (!await needsRepair(change)) continue;
      if (await linkTarget(change.file)) await unlink(change.file);
      await rename(staged, change.file);
    }
  } finally { await owner.close(); }
}
