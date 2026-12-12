import { lstat, mkdtemp, rename } from 'node:fs/promises';
import path from 'node:path';
import type { StorageClient } from '../workers/storage-client.js';
import type { DownloadPreferences } from '../../shared/contracts/download-preferences.js';
import type { JavaPackage } from '../java/runtime.js';
import { ensureChildDirectory } from './instance-files.js';
import { guardDirectory, hasCode as fileHasCode } from '../storage/files.js';
import { InstallerError } from './installer-error.js';
import { HashPool } from '../workers/hash-pool.js';
import { NativeExtractor } from '../workers/native-extractor.js';
import { ObjectStore } from '../objects/store.js';
import { DownloadCoordinator } from '../download/coordinator.js';
import { ArtifactTransfer } from '../download/artifact-transfer.js';
import { SourceTransfer } from '../download/source-transfer.js';
import { RequestBudget } from '../download/request-budget.js';
import { InstallDownloadService } from './downloads.js';
import { FileViewService } from './file-views.js';
import { InstallerArchiveExtractor } from '../workers/installer-archive-extractor.js';

export interface InstallRuntime { rootId: string; dataDirectory: string; objects: ObjectStore; hashes: HashPool; extractor: NativeExtractor; installerExtractor: InstallerArchiveExtractor; coordinator: DownloadCoordinator; downloads: InstallDownloadService; views: FileViewService }

/** Owns the single verified download, object and materialization runtime for an installation root. */
export class InstallArtifacts {
  private runtime?: Promise<InstallRuntime>;
  private readonly requestBudget = new RequestBudget();
  private closed = false;
  private relocating = false;
  private inspection?: Promise<unknown>;

  constructor(private readonly storage: StorageClient, private readonly entry: string | URL,
    private readonly downloadPreferences: () => Readonly<DownloadPreferences>, private readonly request: typeof fetch) {}

  /** Keeps the registration stable while an object store is open or opening. */
  reserveRelocation(): (() => void) | undefined {
    if (this.runtime || this.inspection || this.relocating) return undefined;
    this.relocating = true;
    return () => { this.relocating = false; };
  }

  /** Pin the registered directory while reading. Opening the writable runtime would create a store and lock. */
  withReadOnlyHashes<T>(inspect: (hashes: Pick<HashPool, 'hash'>) => Promise<T>): Promise<T> {
    if (this.closed || this.relocating || this.inspection) return Promise.reject(new InstallerError('ROOT_UNAVAILABLE'));
    const hashes = new HashPool(this.entry, 1);
    const pending = Promise.resolve().then(() => inspect(hashes))
      .finally(() => hashes.close()).finally(() => { delete this.inspection; });
    this.inspection = pending;
    return pending;
  }

  async open(): Promise<InstallRuntime> {
    if (this.closed) throw new InstallerError('INSTALL_FAILED');
    if (this.relocating) throw new InstallerError('ROOT_UNAVAILABLE');
    if (!this.runtime) {
      let retrySafe = true;
      const pending = (async () => {
        const registration = await this.storage.readInstallation(); if (!registration) throw new InstallerError('ROOT_UNAVAILABLE');
        const { rootId, dataDirectory } = registration.data; const store = await ensureChildDirectory(dataDirectory, 'store');
        const hashes = new HashPool(this.entry); const extractor = new NativeExtractor(this.entry); const installerExtractor = new InstallerArchiveExtractor(this.entry);
        let objects: ObjectStore | undefined; let coordinator: DownloadCoordinator | undefined;
        try {
          objects = await ObjectStore.open(store, this.storage, hashes);
          const concurrency = (): number => this.downloadPreferences().fileConcurrency;
          coordinator = new DownloadCoordinator(new ArtifactTransfer(new SourceTransfer(this.downloadPreferences, this.request, this.requestBudget), this.storage, objects), objects, concurrency);
          return { rootId, dataDirectory, hashes, extractor, installerExtractor, objects, coordinator, downloads: new InstallDownloadService(coordinator, objects, concurrency), views: new FileViewService(store, objects, hashes) };
        } catch (error) {
          const results = await Promise.allSettled([...(coordinator ? [coordinator.close()] : []), extractor.close(), installerExtractor.close()]);
          if (objects) results.push(...await Promise.allSettled([objects.close()]));
          results.push(...await Promise.allSettled([hashes.close()]));
          if (results.some(result => result.status === 'rejected')) { retrySafe = false; throw new InstallerError('NEEDS_RECOVERY'); }
          throw error;
        }
      })();
      this.runtime = pending;
      // Only this fully-cleaned failure may release its own cache; concurrent callers share pending.
      void pending.catch(() => { if (retrySafe && this.runtime === pending) delete this.runtime; });
    }
    return this.runtime;
  }

  /** Publishes an immutable, content-addressed official JVM only after all files verify. Never overwrites an existing runtime. */
  async prepareJava(pack: JavaPackage, consumerId: string, signal: AbortSignal): Promise<string> {
    const runtime = await this.open();
    const parent = await ensureChildDirectory(runtime.dataDirectory, 'runtimes', 'java');
    const destination = path.join(parent, pack.digest);
    let exists = false;
    try { await guardDirectory(destination); exists = true; } catch (error) { if (!fileHasCode(error, 'ENOENT')) throw error; }
    if (exists) {
      for (const file of pack.files) {
        if (signal.aborted) throw new InstallerError('CANCELLED');
        const target = path.join(destination, file.relative); await guardDirectory(path.dirname(target));
        const stat = await lstat(target); if (!stat.isFile() || stat.isSymbolicLink()) throw new InstallerError('NEEDS_RECOVERY');
        const hash = await runtime.hashes.hash(target, { maximumBytes: file.spec.expected.size, signal });
        if (hash.size !== file.spec.expected.size || hash.sha1 !== file.spec.expected.digest) throw new InstallerError('NEEDS_RECOVERY');
      }
    } else {
      const staging = await mkdtemp(path.join(parent, '.preparing-'));
      // Interrupted staging is never a published runtime. Verified objects remain resumable in the shared store.
      for (const file of pack.files) {
        if (signal.aborted) throw new InstallerError('CANCELLED');
        const object = await runtime.coordinator.request(file.spec, { consumerId, signal }).result;
        await runtime.views.materialize(staging, file.relative, file.spec, object, { mode: 'copy', signal });
      }
      if (signal.aborted) throw new InstallerError('CANCELLED');
      await guardDirectory(parent); await rename(staging, destination);
    }
    return path.join(destination, 'bin/java.exe');
  }

  /** Joins workers and releases shared objects after all consumers have stopped. */
  async close(): Promise<void> {
    this.closed = true;
    await this.inspection?.catch(() => {});
    const runtime = await this.runtime?.catch(() => undefined);
    if (runtime) {
      const stopped = await Promise.allSettled([runtime.coordinator.close(), runtime.extractor.close(), runtime.installerExtractor.close()]);
      try { await runtime.objects.close(); } finally { await runtime.hashes.close(); }
      if (stopped.some(result => result.status === 'rejected')) throw new InstallerError('NEEDS_RECOVERY');
    }
  }
}
