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
import { sourceKey } from '../objects/provenance.js';
import { readObjectProof, storedObjectFile } from '../objects/store.js';
import type { ResourceRecord } from '../storage/resources.js';
import { digestFile } from '../workers/hash-session.js';
import { HashPool } from '../workers/hash-pool.js';

type LibraryRecords = Pick<StorageClient, 'readInstances' | 'readInstance' | 'readModTransaction' | 'readResources'>;
interface LinkChange { file: string; previous: string; target: string; type: 'junction' | 'file'; resource?: ResourceRecord }

function mismatch(): never { throw new StorageError('INVALID_RECORD'); }
function samePath(left: string, right: string): boolean { return path.relative(left, right) === ''; }

async function linkTarget(file: string): Promise<string | undefined> {
  try {
    const target = await readlink(file);
    // Published links are absolute. Normalizing an unknown "../" through a link could mask a foreign target.
    if (!path.isAbsolute(target) || target.split(/[\\/]/).includes('..')) mismatch();
    return target;
  }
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
  if (change.resource && !current && !staged) return false;
  if (current && !samePath(current, change.previous)) mismatch();
  return true;
}

/** A resource receipt records the object but not the projection mode. Never recreate a missing copy. */
async function resourceLinks(records: LibraryRecords, previous: Installation, directory: string, changes: Map<string, LinkChange>): Promise<void> {
  const library = await records.readResources();
  if (!library) return;
  if (library.data.rootId !== previous.rootId) mismatch();
  for (const item of library.data.items) {
    const object = item.object;
    if (!object || !item.downloaded && item.errorCode !== 'NEEDS_RECOVERY') continue;
    const file = path.join(directory, 'resource-library', item.kind, item.taskId, item.filename);
    try { await guardDirectory(path.dirname(file)); }
    catch (error) { if (hasCode(error, 'ENOENT')) continue; throw error; }
    try {
      const info = await lstat(file);
      if (info.isFile()) continue;
      if (!info.isSymbolicLink()) mismatch();
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
      // Only an interrupted, already staged replacement proves a missing entry was a link.
    }
    const change: LinkChange = { file, previous: storedObjectFile(path.join(previous.dataDirectory, 'store'), object.digest),
      target: storedObjectFile(path.join(directory, 'store'), object.digest), type: 'file', resource: item };
    if (await needsRepair(change)) changes.set(file, change);
  }
}

async function verifyResourceTarget(store: string, change: LinkChange, hashes: HashPool | undefined): Promise<void> {
  const item = change.resource;
  if (!item) return;
  const object = item.object;
  if (!object || object.size !== item.size || object.sourceKey !== sourceKey(item.spec.expected, item.spec.anchor)) mismatch();
  if (!samePath(storedObjectFile(store, object.digest), change.target)) mismatch();
  const proof = await readObjectProof(store, object.digest, object.sourceKey).catch(() => undefined);
  if (!proof) mismatch();
  const info = await lstat(change.target);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== object.size) mismatch();
  const bytes = hashes ? await hashes.hash(change.target, { maximumBytes: object.size })
    : await digestFile(change.target, object.size, () => {});
  if (bytes.size !== object.size || bytes.sha256 !== object.digest || bytes.sha1 !== item.fileId) mismatch();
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
  await resourceLinks(records, previous, directory, changes);
  const index = await records.readInstances();
  const ready = index?.data.items.filter(item => item.rootId === rootId && item.state === 'ready') ?? [];
  if (!ready.length) return [...changes.values()];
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
      const target = receipt.mode === 'copy' ? file : storedObjectFile(store, object.digest);
      await guardDirectory(path.dirname(target));
      const info = await lstat(target);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== object.size || (receipt.mode === 'copy' && info.nlink !== 1)) mismatch();
      if (receipt.mode === 'symlink') await inspect(file, target, 'file');
    }
  }
  return [...changes.values()];
}

/** Rebinds only a recorded link to its corresponding object or view under the selected root. */
export async function repairRootLinks(directory: string, changes: readonly LinkChange[], worker?: string | URL,
  checkAuthorization: () => void = () => {}): Promise<void> {
  if (!changes.length) return;
  const store = await guardDirectory(path.join(directory, 'store'));
  const owner = await ObjectOwnerLease.acquire(store);
  try {
    // Validate all resource bytes under the store lease before changing the first projection.
    const hashes = worker && changes.some(change => change.resource) ? new HashPool(worker, 1) : undefined;
    try {
      for (const change of changes) if (change.resource) await verifyResourceTarget(store, change, hashes);
    } finally { await hashes?.close(); }
    for (const change of changes) {
      await owner.verify();
      if (!await needsRepair(change)) continue;
      checkAuthorization();
      const staged = stagedLink(change.file);
      if (!await linkTarget(staged)) await symlink(change.target, staged, change.type);
      if (!await needsRepair(change)) continue;
      const current = await linkTarget(change.file);
      if (current) {
        if (!samePath(current, change.previous)) mismatch();
        await unlink(change.file);
      }
      await rename(staged, change.file);
    }
  } finally { await owner.close(); }
}
