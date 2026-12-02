import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, link, lstat, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { resourceFilename } from '../../shared/contracts/resources.js';
import { blocksInstanceWrite } from '../launch/occupancy.js';
import { guardDirectory, hasCode, readRegular } from '../storage/files.js';
import type { StorageClient } from '../workers/storage-client.js';
import { restoreInstallMetadata } from './installer.js';
import { ensureChildDirectory, instanceGameLayout } from './instance-files.js';

export type AddonStorage = Pick<StorageClient, 'readInstallation' | 'readInstance' | 'readGameSessions'> & Partial<Pick<StorageClient, 'get'>>;
export class AddonError extends Error {
  constructor(readonly code: 'INVALID_SENDER' | 'UNAVAILABLE' | 'INSTANCE_CHANGED' | 'INSTANCE_BUSY' | 'FILE_EXISTS') { super(code); }
}
async function directorySignature(directory: string): Promise<string> {
  await guardDirectory(directory);
  const record = await lstat(directory, { bigint: true });
  if (!record.isDirectory() || record.isSymbolicLink() || !record.ino) throw new AddonError('UNAVAILABLE');
  return `${record.dev}:${record.ino}`;
}

async function releaseAddonLease(directory: string, identity: string, lock: string, token: string, temporary?: string): Promise<void> {
  if (await directorySignature(directory) !== identity || (await readRegular(lock, 100))?.toString('utf8') !== token) {
    throw new AddonError('UNAVAILABLE');
  }
  if (temporary) {
    await guardDirectory(path.dirname(temporary));
    await unlink(temporary).catch(() => {});
  }
  await unlink(lock);
}

/** Stage an independent verified copy and publish it exclusively under the current instance lease. */
export async function publishInstanceAddon(storage: AddonStorage, source: {
  file: string; filename: string; kind: 'shader' | 'resourcepack'; verify(file: string): Promise<void>;
}, instanceId: string, expectedRevision: number, authorize: () => boolean, expectedRoot?: string): Promise<void> {
  const { kind } = source;
  if (!resourceFilename(source.filename) || !source.filename.toLowerCase().endsWith('.zip')) throw new AddonError('UNAVAILABLE');
  const root = await storage.readInstallation();
  const record = await storage.readInstance(instanceId);
  if (!root || expectedRoot !== undefined && root.data.rootId !== expectedRoot || !record || record.revision !== expectedRevision || record.data.phase !== 'ready'
    || record.data.summary.rootId !== root.data.rootId || record.data.summary.isolation === 'off') throw new AddonError('INSTANCE_CHANGED');
  const directory = instanceGameLayout(root.data.dataDirectory, record.data.summary, restoreInstallMetadata(record.data)).gameDirectory;
  const identity = await directorySignature(directory);
  if (!authorize()) throw new AddonError('INVALID_SENDER');
  const lock = path.join(directory, 'oucl.session.lock');
  const token = randomUUID();
  let handle;
  try { handle = await open(lock, 'wx', 0o600); }
  catch (error) { throw new AddonError(hasCode(error, 'EEXIST') ? 'INSTANCE_BUSY' : 'UNAVAILABLE'); }
  let temporary: string | undefined;
  try {
    try { await handle.writeFile(token); await handle.sync(); } finally { await handle.close(); }
    const target = await ensureChildDirectory(directory, kind === 'shader' ? 'shaderpacks' : 'resourcepacks');
    const targetIdentity = await directorySignature(target);
    const staging = await ensureChildDirectory(directory, '.oucl-web-staging');
    await source.verify(source.file);
    temporary = path.join(staging, `${randomUUID()}.zip`);
    await copyFile(source.file, temporary, constants.COPYFILE_EXCL);
    await chmod(temporary, 0o600);
    await source.verify(temporary);
    const [liveRoot, liveInstance, liveSessions] = await Promise.all([storage.readInstallation(), storage.readInstance(instanceId), storage.readGameSessions()]);
    if (liveRoot?.data.rootId !== root.data.rootId || liveRoot.data.dataDirectory !== root.data.dataDirectory
      || liveInstance?.revision !== expectedRevision || liveInstance.data.phase !== 'ready') throw new AddonError('INSTANCE_CHANGED');
    if (await blocksInstanceWrite(liveSessions?.data, storage, root.data.rootId, instanceId)) throw new AddonError('INSTANCE_BUSY');
    if (await directorySignature(directory) !== identity || await directorySignature(target) !== targetIdentity
      || (await readRegular(lock, 100))?.toString('utf8') !== token) throw new AddonError('UNAVAILABLE');
    if (!authorize()) throw new AddonError('INVALID_SENDER');
    try { await link(temporary, path.join(target, source.filename)); }
    catch (error) { throw new AddonError(hasCode(error, 'EEXIST') ? 'FILE_EXISTS' : 'UNAVAILABLE'); }
  } finally { await releaseAddonLease(directory, identity, lock, token, temporary); }
}
