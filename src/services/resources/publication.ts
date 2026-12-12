import { lstat, readlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { InstallerService } from '../install/installer.js';
import { sourceKey } from '../objects/provenance.js';
import { guardDirectory, hasCode } from '../storage/files.js';
import type { Installation } from '../storage/installation.js';
import type { ResourceRecord } from '../storage/resources.js';

const parentDirectory = (directory: string, item: ResourceRecord): string =>
  path.join(directory, 'resource-library', item.kind, item.taskId);

/** Even a dangling link or an unreadable parent is evidence we cannot safely discard. */
export async function unpublished(directory: string, item: ResourceRecord): Promise<boolean> {
  try { await guardDirectory(directory); } catch { return false; }
  try {
    const parent = await guardDirectory(parentDirectory(directory, item));
    await lstat(path.join(parent, item.filename));
    return false;
  } catch (error) { return hasCode(error, 'ENOENT'); }
}

/** Verify an interrupted publication without creating a missing view or trusting its JSON flag alone. */
export async function verifiedPublication(installer: Partial<Pick<InstallerService, 'verifiedResourceFile'>>,
  root: Installation, item: ResourceRecord): Promise<boolean> {
  try {
    const object = item.object;
    if (!installer.verifiedResourceFile || !object || object.size !== item.size
      || object.sourceKey !== sourceKey(item.spec.expected, item.spec.anchor)) return false;
    const parent = await guardDirectory(parentDirectory(root.dataDirectory, item));
    const file = path.join(parent, item.filename);
    const info = await lstat(file);
    if (!info.isSymbolicLink() && (!info.isFile() || info.nlink !== 1 || info.size !== item.size)) return false;
    // A previously withdrawn receipt is only a candidate. The shared object owner checks
    // its exact provenance sidecar and hashes the object before we can restore the flag.
    const source = await installer.verifiedResourceFile(root.rootId, { ...item, downloaded: true });
    if (info.isSymbolicLink()) {
      const target = path.join(await guardDirectory(path.dirname(source.file)), object.digest);
      return path.resolve(parent, await readlink(file)) === target && await realpath(file) === await realpath(source.file);
    }
    await source.verify(file);
    return true;
  } catch { return false; }
}
