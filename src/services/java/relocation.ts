import type { Stats } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import { installRelativePath } from '../../core/install/assets.js';
import type { InstallRuntime } from '../install/artifacts.js';
import type { StorageClient } from '../workers/storage-client.js';
import { guardDirectory, hasCode } from '../storage/files.js';
import type { HashResult } from '../workers/protocol.js';
import { JavaRuntimeError } from './runtime.js';
import type { JavaPackage } from './runtime.js';

type Runtime = Pick<InstallRuntime, 'dataDirectory' | 'hashes' | 'objects'>;
type Journal = Pick<StorageClient, 'getTransfer'>;
type Evidence = { pack: JavaPackage } | { journal: Journal };

async function requireUnchanged(target: string, before: Stats): Promise<void> {
  const after = await lstat(target);
  if (after.isSymbolicLink() || after.dev !== before.dev || after.ino !== before.ino || after.mode !== before.mode
    || after.size !== before.size || after.nlink !== before.nlink || after.ctimeMs !== before.ctimeMs || after.mtimeMs !== before.mtimeMs) {
    throw new JavaRuntimeError('NEEDS_RECOVERY');
  }
}

async function verifyRecordedFile(runtime: Runtime, journal: Journal, digest: string, relative: string,
  bytes: HashResult, signal: AbortSignal): Promise<boolean> {
  const object = await runtime.objects.lookup(
    { algorithm: 'sha1', digest: bytes.sha1, size: bytes.size, provenanceId: `java:${digest}` },
    { kind: 'mojang-runtime', algorithm: 'sha1', digest }, { maximumBytes: bytes.size, signal });
  if (!object || object.digest !== bytes.sha256 || object.size !== bytes.size) throw new JavaRuntimeError('NEEDS_RECOVERY');
  // Object keys bind bytes to a package but omit filenames. Require original
  // transfer roles before loading native binaries or Java code.
  if (!/\.(?:exe|dll|jar)$/i.test(relative) && relative !== 'lib/modules') return true;
  if (signal.aborted) throw new JavaRuntimeError('CANCELLED');
  const transfer = await journal.getTransfer(object.sourceKey);
  if (!transfer) return false;
  if (transfer.key !== object.sourceKey || transfer.state !== 'committed' || transfer.objectDigest !== object.digest
    || transfer.url !== `https://piston-data.mojang.com/v1/objects/${bytes.sha1}/${path.posix.basename(relative)}`) {
    throw new JavaRuntimeError('NEEDS_RECOVERY');
  }
  return true;
}

/** A pinned manifest can verify an existing installation directly. Offline discovery
 * can only use a registered digest plus prior proofs, never adopt bytes from the tree. */
export async function verifyJavaTree(runtime: Runtime, digest: string, evidence: Evidence,
  signal: AbortSignal): Promise<string | undefined> {
  const check = (): void => { if (signal.aborted) throw new JavaRuntimeError('CANCELLED'); };
  check();
  if (!/^[a-f0-9]{40}$/.test(digest)) throw new JavaRuntimeError('NEEDS_RECOVERY');
  const destination = path.join(runtime.dataDirectory, 'runtimes', 'java', digest);
  let root: string;
  try { root = await guardDirectory(destination); }
  catch (error) {
    check();
    if (hasCode(error, 'ENOENT')) return undefined;
    throw new JavaRuntimeError('NEEDS_RECOVERY');
  }
  const expected = 'pack' in evidence ? new Map(evidence.pack.files.map(file => [file.relative, file.spec.expected])) : undefined;
  const seen = new Set<string>();
  const directories = [''];
  let total = 0; let files = 0; let executable: string | undefined; let incomplete = false;
  try {
    const inspected = new Map<string, Stats>([[root, await lstat(root)]]);
    while (directories.length) {
      check();
      const parent = directories.pop()!;
      const directory = await guardDirectory(path.join(root, parent));
      for await (const entry of await opendir(directory)) {
        check();
        const relative = installRelativePath(parent ? `${parent}/${entry.name}` : entry.name);
        if (seen.size >= 20000 || seen.has(relative.toLowerCase())) throw new JavaRuntimeError('NEEDS_RECOVERY');
        seen.add(relative.toLowerCase());
        const target = path.join(directory, entry.name);
        const stat = await lstat(target);
        if (stat.isSymbolicLink()) throw new JavaRuntimeError('NEEDS_RECOVERY');
        inspected.set(target, stat);
        if (stat.isDirectory()) { directories.push(relative); continue; }
        files++; total += stat.size;
        if (!stat.isFile() || stat.nlink !== 1 || files > 10000 || stat.size > 512 * 1024 ** 2 || total > 1024 ** 3) {
          throw new JavaRuntimeError('NEEDS_RECOVERY');
        }
        const bytes = await runtime.hashes.hash(target, { maximumBytes: stat.size, signal });
        check();
        if (stat.size !== bytes.size) throw new JavaRuntimeError('NEEDS_RECOVERY');
        if (relative === 'bin/java.exe' && stat.size) executable = target;
        if ('journal' in evidence) {
          if (!await verifyRecordedFile(runtime, evidence.journal, digest, relative, bytes, signal)) incomplete = true;
        } else {
          const source = expected?.get(relative);
          if (!source || bytes.size !== source.size || bytes.sha1 !== source.digest) throw new JavaRuntimeError('NEEDS_RECOVERY');
          expected?.delete(relative);
        }
      }
    }
    // A package can include hundreds of files. Recheck earlier entries and the
    // directory membership after hashing the last file, before handing off to Java.
    for (const [target, stat] of inspected) { check(); await requireUnchanged(target, stat); }
    check();
    if (!executable || expected?.size) throw new JavaRuntimeError('NEEDS_RECOVERY');
    // Legacy stores without a transfer receipt need the pinned online manifest.
    return incomplete ? undefined : executable;
  } catch {
    check();
    throw new JavaRuntimeError('NEEDS_RECOVERY');
  }
}
