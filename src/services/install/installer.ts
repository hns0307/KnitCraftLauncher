import { lstat } from 'node:fs/promises';
import { guardDirectory } from '../storage/files.js';
import type { DownloadSpec, TransferOptions } from '../download/types.js';
import type { ObjectRef } from '../objects/store.js';
import { ResourceContractError } from '../../shared/contracts/resources.js';
import type { ResourceRecord } from '../storage/resources.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import path from 'node:path';
import { release } from 'node:os';
import { resolveClientVersion } from '../../core/version/resolve.js';
import { parseAssetIndex } from '../../core/install/assets.js';
import { aliasAssetViews, assetIndexAlias, planVanillaInstall } from '../../core/install/plan.js';
import { applyWorkerEvent, controlTask, createExecution } from '../../core/task/machine.js';
import type { Execution, WorkerEvent } from '../../core/task/machine.js';
import { TASK_PAGE_SIZE } from '../storage/tasks.js';
import type { StoredTask } from '../storage/tasks.js';
import type { InstanceRecord, InstanceSummary } from '../storage/instance-records.js';
import { parseInstanceSummary } from '../storage/instance-records.js';
import { StorageClient } from '../workers/storage-client.js';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../../shared/contracts/download-preferences.js';
import type { DownloadPreferences } from '../../shared/contracts/download-preferences.js';
import type { InstallMetadataService, PreparedInstallMetadata } from '../catalog/install-metadata.js';
import type { LoaderInstallMetadataService, PreparedLoaderMetadata } from '../loaders/install-metadata.js';
import { parseStoredLoaderProfile } from '../loaders/install-metadata.js';
import { composeLoaderInstall } from '../loaders/compose.js';
import type { InstallDownloadProgress } from './downloads.js';
import { artifactSpec } from './metadata-object.js';
import { ensureChildDirectory, instanceGameLayout, prepareInstanceDirectories, prepareInstanceNatives, versionDocuments, viewTarget, writeDerivedJson } from './instance-files.js';
import { hasCode } from '../storage/files.js';
import { InstallArtifacts } from './artifacts.js';
import type { InstallRuntime } from './artifacts.js';
import { InstallerError } from './installer-error.js';
export { InstallerError } from './installer-error.js';
import { installIdentity, reconcileBareReceipt, reconcileInactiveInstall, reconcileInstallIndex } from './reservations.js';
export { installIdentity } from './reservations.js';
import { verifyLaunchInputs } from './launch-inputs.js';
import type { JavaPackage } from '../java/runtime.js';
import type { InstanceV2Summary } from '../../shared/contracts/instances-v2.js';
import { composeInstallerInstall, parseStoredInstallerProfile } from '../loaders/installer-compose.js';
import type { InstallerPreparationService } from '../loaders/installer-preparation.js';
import type { PreparedInstallerMetadata } from '../loaders/installer-install-metadata.js';
import { processInstallerWorkspace } from '../loaders/installer-processing.js';
import { publishProcessorOutputs } from '../loaders/processor-outputs.js';
import type { PersistedLoaderMetadata } from '../storage/instance-records.js';
import { ModInventoryService } from '../mods/inventory.js';
import { modInventoryContext } from '../mods/context.js';
import { InstalledLanguageReader } from '../mods/languages.js';
import { ModArchiveReader } from '../workers/mod-archive-reader.js';
import type { NativeFileFact } from './launch-snapshot.js';

export interface CreateInstanceInput { rootId: string; mcVersionId: string; displayName: string; isolation: InstanceSummary['isolation'] }
export interface CreateLoaderInstanceInput extends CreateInstanceInput { loader: { kind: 'fabric' | 'quilt' | 'forge' | 'neoforge'; version: string } }
type CreateInput = CreateInstanceInput & { loader?: CreateLoaderInstanceInput['loader']; packSha256?: string };
type PackAdmissionGuard = (registration: Awaited<ReturnType<StorageClient['readInstallation']>>) => undefined;
export interface AttachedPackFiles {
  sha256: string;
  stage?(signal: AbortSignal): Promise<void>;
  publish(gameDirectory: string, signal: AbortSignal): Promise<void>;
  dispose?(): Promise<void>;
}
function canonicalLoaderInput(input: CreateLoaderInstanceInput): CreateInput {
  return { rootId: input.rootId.toLowerCase(), mcVersionId: input.mcVersionId, displayName: input.displayName,
    isolation: input.isolation, loader: { ...input.loader } };
}
interface InstallTaskView { task: StoredTask; stage: string; instance?: InstanceSummary }
interface LiveInstall { task: StoredTask; stage: string; controller: AbortController; done: Promise<void>; changes: Promise<void>; progress?: InstallDownloadProgress; progressWrite?: Promise<void>; failure?: unknown }
function isInstallerMetadata(value: PreparedInstallMetadata | PreparedLoaderMetadata | PreparedInstallerMetadata): value is PreparedInstallerMetadata {
  return 'loader' in value && (value.loader.kind === 'forge' || value.loader.kind === 'neoforge');
}

/** Reconstructs the pinned plan from exact original documents, not transient renderer state. */
export function restoreInstallMetadata(record: InstanceRecord): PreparedInstallMetadata {
  const stored = record.metadata; if (!stored) throw new InstallerError('NEEDS_RECOVERY');
  const documents = Object.fromEntries(Object.entries(stored.versionDocuments).map(([id, body]) => [id, JSON.parse(body) as unknown]));
  const version = resolveClientVersion(record.summary.mcVersionId, documents, stored.environment ?? { os: 'windows', arch: 'x64', osVersion: '10.0', features: {} });
  const assets = parseAssetIndex(JSON.parse(stored.assetIndexBody) as unknown);
  const projection = (result: PreparedInstallMetadata): PreparedInstallMetadata => {
    const index = result.version.assetIndex; if (!index) throw new InstallerError('NEEDS_RECOVERY');
    const artifactId = `sha1-${index.sha1.toLowerCase()}`;
    const legacy = `indexes/${index.id}.json`; const aliased = `indexes/${assetIndexAlias(result.version)}.json`;
    const candidates = (record.receipts ?? []).filter(item => item.area === 'assets' && item.artifactId === artifactId && (item.path === legacy || item.path === aliased));
    if (candidates.length > 1 || record.phase === 'ready' && candidates.length !== 1) throw new InstallerError('NEEDS_RECOVERY');
    return candidates[0]?.path === aliased ? { ...result, plan: aliasAssetViews(result.plan, result.version) } : result;
  };
  if (!stored.loader) return projection({ version, assets, plan: planVanillaInstall(version, stored.metadataSha1ByVersion, assets), ...stored });
  const environment = stored.environment; if (!environment) throw new InstallerError('NEEDS_RECOVERY');
  try {
    if (stored.loader.kind === 'forge' || stored.loader.kind === 'neoforge') {
      const profile = parseStoredInstallerProfile(stored.loader.kind, record.summary.mcVersionId, stored.loader.version,
        stored.loader.profileBody, stored.loader.profileSha256, stored.loader.versionBody, stored.loader.versionSha256);
      const composed = composeInstallerInstall({ baseVersionDocuments: stored.versionDocuments, baseMetadataSha1ByVersion: stored.metadataSha1ByVersion,
        assets, profile, profileSha256: stored.loader.profileSha256, environment });
      return projection({ version: composed.version, assets, plan: composed.plan, ...stored });
    }
    const profile = parseStoredLoaderProfile(stored.loader.kind, record.summary.mcVersionId, stored.loader.version, stored.loader.profileBody, stored.loader.profileSha256);
    const libraries = { libraries: stored.loader.libraries, totalBytes: stored.loader.libraries.reduce((sum, item) => sum + item.spec.expected.size, 0) };
    const composed = composeLoaderInstall({ baseVersionDocuments: stored.versionDocuments, baseMetadataSha1ByVersion: stored.metadataSha1ByVersion,
      assets, profile, profileSha256: stored.loader.profileSha256, libraries, environment });
    return projection({ version: composed.version, assets, plan: composed.plan, ...stored });
  } catch { throw new InstallerError('NEEDS_RECOVERY'); }
}

/** Owns actual vanilla installation effects and the existing JSON/SQLite task repositories. */
export class InstallerService {
  private readonly live = new Map<string, LiveInstall>();
  private readonly admissions = new Map<string, Promise<{ taskId: string }>>();
  private admissionTail: Promise<void> = Promise.resolve();
  private indexTail: Promise<void> = Promise.resolve();
  private fileTail: Promise<void> = Promise.resolve();
  private closed = false;
  private closing?: Promise<void>;
  private readonly artifacts: InstallArtifacts;
  private readonly ownsArtifacts: boolean;
  private inspectingLaunchMods = false;
  constructor(private readonly storage: StorageClient, private readonly entry: string | URL, private readonly metadata: InstallMetadataService,
    private readonly loaderMetadata?: LoaderInstallMetadataService, private readonly installerPreparation?: InstallerPreparationService,
    private readonly processorJava?: (major: 17 | 21, consumerId: string, signal: AbortSignal) => Promise<string>,
    downloadPreferences: () => Readonly<DownloadPreferences> = () => DEFAULT_DOWNLOAD_PREFERENCES, request: typeof fetch = fetch,
    artifacts?: InstallArtifacts) {
    this.ownsArtifacts = artifacts === undefined;
    this.artifacts = artifacts ?? new InstallArtifacts(storage, entry, downloadPreferences, request);
  }

  /** Adapts the shared artifact owner for existing callers. */
  prepareJava(pack: JavaPackage, consumerId: string, signal: AbortSignal): Promise<string> {
    if (this.closed) return Promise.reject(new InstallerError('INSTALL_FAILED'));
    return this.artifacts.prepareJava(pack, consumerId, signal);
  }

  /** Shares the same offline verification as the bundled Java plugin. */
  findMovedJava(manifestSha1: string, signal: AbortSignal): Promise<string | undefined> {
    if (this.closed) return Promise.reject(new InstallerError('INSTALL_FAILED'));
    return this.artifacts.findMovedJava(manifestSha1, signal);
  }

  /** Shares the single object-store owner and bounded coordinator with resource downloads. */
  async transferResource(spec: DownloadSpec, taskId: string, options: TransferOptions): Promise<ObjectRef> {
    const runtime = await this.resources();
    return runtime.coordinator.request(spec, { consumerId: taskId, ...options }).result;
  }
  /** Bind an instance import to the shared object's current provenance and verify the staged bytes too. */
  async verifiedResourceFile(rootId: string, record: ResourceRecord) {
    const runtime = await this.resources();
    const object = await runtime.objects.lookup(record.spec.expected, record.spec.anchor);
    if (runtime.rootId !== rootId || !record.downloaded || !object || !record.object
      || object.digest !== record.object.digest || object.sourceKey !== record.object.sourceKey || object.size !== record.size) throw new ResourceContractError('HASH_MISMATCH');
    const directory = path.join(runtime.dataDirectory, 'store', 'objects', 'sha256', object.digest.slice(0, 2));
    await guardDirectory(directory);
    return { file: path.join(directory, object.digest), verify: async (file: string) => {
      const hash = await runtime.hashes.hash(file, { maximumBytes: record.size });
      if (hash.size !== record.size || hash.sha1 !== record.fileId || hash.sha256 !== object.digest) throw new ResourceContractError('HASH_MISMATCH');
    } };
  }

  /** Publishes a verified resource into its fixed task namespace; no instance files are touched. */
  async materializeResource(record: ResourceRecord, object: ObjectRef): Promise<void> {
    const runtime = await this.resources(); const library = await ensureChildDirectory(runtime.dataDirectory, 'resource-library');
    await runtime.views.materialize(library, `${record.kind}/${record.taskId}/${record.filename}`, record.spec, object, { mode: 'prefer-link' });
  }

  /** An admitted installation keeps its loader and artifact preparation available. */
  hasLiveInstalls(): boolean { return this.admissions.size > 0 || this.live.size > 0; }

  private resources(): Promise<InstallRuntime> {
    if (this.closed) throw new InstallerError('INSTALL_FAILED');
    return this.artifacts.open();
  }
  private index(summary: InstanceSummary): Promise<void> {
    const update = this.indexTail.then(async () => {
      const stored = await this.storage.readInstances(); const items = stored?.data.items ?? [];
      if (isDeepStrictEqual(items.find(item => item.instanceId === summary.instanceId), summary)) return;
      const others = items.filter(item => item.instanceId !== summary.instanceId);
      await this.storage.writeInstances(stored?.revision ?? 0, { items: [...others, summary] });
    });
    this.indexTail = update.catch(() => {}); return update;
  }
  private async save(record: InstanceRecord, phase: InstanceRecord['phase'], patch: Partial<Pick<InstanceRecord, 'metadata' | 'objects' | 'receipts'>> = {}): Promise<InstanceRecord> {
    const state = ['reserved', 'prepared', 'downloaded', 'materializing'].includes(phase) ? 'installing' : phase as InstanceSummary['state'];
    const next: InstanceRecord = { ...record, ...patch, phase, summary: { ...record.summary, state, revision: record.summary.revision + 1 } };
    const result = await this.storage.writeInstance(record.summary.instanceId, record.summary.revision, next);
    await this.index(result.data.summary); return result.data;
  }

  /** Reuses the existing object owner and serialized file lane to verify a ready instance before launch. */
  async prepareLaunch(instanceId: string, expectedRevision: number, signal: AbortSignal) {
    if (this.closed) throw new InstallerError('INSTALL_FAILED');
    const operation = this.fileTail.then(async () => {
      if (signal.aborted) throw new InstallerError('CANCELLED');
      const runtime = await this.resources(); const record = await this.storage.readInstance(instanceId);
      if (!record || record.data.summary.rootId !== runtime.rootId || record.data.phase !== 'ready') throw new InstallerError('INSTANCE_NOT_FOUND');
      if (record.revision !== expectedRevision) throw new InstallerError('NEEDS_RECOVERY');
      const loader = record.data.metadata?.loader;
      if (loader?.kind === 'forge' || loader?.kind === 'neoforge') {
        if (!this.installerPreparation) throw new InstallerError('NEEDS_RECOVERY');
        await this.installerPreparation.reopen(loader, { ...runtime, extractor: runtime.installerExtractor }, signal);
      }
      const transaction = record.data.modCommitId ? await this.storage.readModTransaction(record.data.modCommitId) : undefined;
      return verifyLaunchInputs(runtime, record, restoreInstallMetadata(record.data), signal, transaction?.data);
    });
    this.fileTail = operation.then(() => {}, () => {}); return operation;
  }
  /** Read-only final verification; caller holds the existing gameDir lease. No fileTail or repair is entered. */
  async verifyPreparedLaunch(instanceId: string, expectedRevision: number, nativeFiles: readonly NativeFileFact[], signal: AbortSignal) {
    if (this.closed) throw new InstallerError('INSTALL_FAILED');
    const runtime = await this.resources(); const record = await this.storage.readInstance(instanceId);
    if (!record || record.data.phase !== 'ready' || record.data.summary.rootId !== runtime.rootId || record.revision !== expectedRevision) throw new InstallerError('NEEDS_RECOVERY');
    const transaction = record.data.modCommitId ? await this.storage.readModTransaction(record.data.modCommitId) : undefined;
    return verifyLaunchInputs(runtime, record, restoreInstallMetadata(record.data), signal, transaction?.data, nativeFiles);
  }
  /** Binds the local active inventory check to this launch's actual Java version; never selects a second JVM. */
  async inspectLaunchMods(instanceId: string, expectedRevision: number, javaVersion: string, signal: AbortSignal) {
    if (this.closed || this.inspectingLaunchMods) throw new InstallerError('INSTALL_FAILED');
    this.inspectingLaunchMods = true;
    try {
      const scanner = new ModArchiveReader(this.entry);
      const context = modInventoryContext(this.storage, new InstalledLanguageReader(scanner), { read: async () => javaVersion });
      return await new ModInventoryService(context, scanner).scan(instanceId, expectedRevision, signal);
    } finally { this.inspectingLaunchMods = false; }
  }
  /** Persists idempotent acceptance and reserved identity before admitting background network/filesystem work. */
  create(requestId: string, input: CreateInstanceInput): Promise<{ taskId: string }> {
    const canonical: CreateInput = { rootId: input.rootId.toLowerCase(), mcVersionId: input.mcVersionId, displayName: input.displayName, isolation: input.isolation };
    return this.enqueue(requestId, canonical);
  }
  /** Creates a new isolated instance with verified pack files committed before it can be launched. */
  createFromPack(requestId: string, input: CreateInstanceInput & { loader?: CreateLoaderInstanceInput['loader'] },
    pack: AttachedPackFiles, beforeAccept?: PackAdmissionGuard): Promise<{ taskId: string }> {
    if (input.isolation !== 'on' || !/^[a-f0-9]{64}$/.test(pack.sha256)) return Promise.reject(new InstallerError('INSTALL_FAILED'));
    const canonical: CreateInput = {
      rootId: input.rootId.toLowerCase(), mcVersionId: input.mcVersionId, displayName: input.displayName,
      isolation: 'on', ...(input.loader ? { loader: { ...input.loader } } : {}), packSha256: pack.sha256,
    };
    return this.enqueue(requestId, canonical, pack, beforeAccept);
  }
  /** Admits fixed identities selected through the strict loader contract. */
  createLoader(requestId: string, input: CreateLoaderInstanceInput): Promise<{ taskId: string }> {
    if (input.isolation !== 'on') return Promise.reject(new InstallerError('INSTALL_FAILED'));
    const canonical = canonicalLoaderInput(input);
    return this.enqueue(requestId, canonical);
  }
  /** Recover a matching loader receipt before catalog access, without admitting another executor. */
  async findAcceptedLoader(requestId: string, input: CreateLoaderInstanceInput): Promise<{ taskId: string } | undefined> {
    if (this.closed || input.isolation !== 'on') throw new InstallerError('INSTALL_FAILED');
    const canonical = canonicalLoaderInput(input); const registered = await this.storage.readInstallation();
    if (!registered || registered.data.rootId !== canonical.rootId) throw new InstallerError('ROOT_UNAVAILABLE');
    const digest = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
    const task = await this.storage.findAccepted(canonical.rootId, requestId.toLowerCase(), 'install', digest);
    if (!task) return undefined;
    return this.queueAdmission(requestId, canonical, async () => {
      if (this.closed) throw new InstallerError('INSTALL_FAILED');
      if (this.live.has(task.taskId)) return { taskId: task.taskId };
      // Another admission may have completed while this lookup waited for its turn.
      const current = await this.storage.findAccepted(canonical.rootId, requestId.toLowerCase(), 'install', digest);
      if (!current || current.taskId !== task.taskId) throw new InstallerError('NEEDS_RECOVERY');
      if (!await this.reconcileSaved(canonical, current)) await reconcileBareReceipt(this.storage, current);
      return { taskId: task.taskId };
    });
  }
  private enqueue(requestId: string, canonical: CreateInput, pack?: AttachedPackFiles, beforeAccept?: PackAdmissionGuard): Promise<{ taskId: string }> {
    return this.queueAdmission(requestId, canonical, () => this.admit(requestId.toLowerCase(), canonical, pack, beforeAccept));
  }
  private queueAdmission(requestId: string, canonical: CreateInput, operation: () => Promise<{ taskId: string }>): Promise<{ taskId: string }> {
    const key = `${canonical.rootId}:${requestId.toLowerCase()}:${JSON.stringify(canonical)}`; const pending = this.admissions.get(key); if (pending) return pending;
    const admitted = this.admissionTail.then(operation);
    this.admissionTail = admitted.then(() => {}, () => {}); this.admissions.set(key, admitted);
    void admitted.finally(() => { this.admissions.delete(key); }).catch(() => {}); return admitted;
  }
  private async reconcileSaved(input: CreateInput, task: StoredTask): Promise<boolean> {
    const instanceId = installIdentity(task.taskId, 'instance');
    const old = await this.storage.readInstance(instanceId);
    if (!old) return false;
    const summary = old.data.summary;
    if (old.revision !== summary.revision || summary.instanceId !== instanceId || summary.rootId !== input.rootId
      || summary.taskId !== task.taskId || summary.mcVersionId !== input.mcVersionId || summary.displayName !== input.displayName
      || input.isolation !== 'inherit' && summary.isolation !== input.isolation
      || input.loader === undefined !== (old.data.loader?.kind === 'vanilla')
      || input.loader !== undefined && (old.data.loader?.kind !== input.loader.kind || old.data.loader.version !== input.loader.version)) {
      throw new InstallerError('NEEDS_RECOVERY');
    }
    await this.index(await reconcileInactiveInstall(this.storage, old.data, task));
    return true;
  }
  private async admit(requestId: string, input: CreateInput, pack?: AttachedPackFiles, beforeAccept?: PackAdmissionGuard): Promise<{ taskId: string }> {
    if (this.closed) throw new InstallerError('INSTALL_FAILED');
    const runtime = await this.resources(); if (runtime.rootId !== input.rootId) throw new InstallerError('ROOT_UNAVAILABLE');
    // Validation happens before task acceptance; display names never enter directory paths.
    const defaultIsolation = (await this.storage.readSettings())?.data.isolationDefault ?? true;
    const seed = parseInstanceSummary({ rootId: input.rootId, mcVersionId: input.mcVersionId, displayName: input.displayName,
      isolation: input.isolation === 'inherit' ? defaultIsolation ? 'on' : 'off' : input.isolation,
      instanceId: input.rootId, taskId: input.rootId, state: 'installing', revision: 1 });
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const receipt = await this.storage.findAccepted(input.rootId, requestId, 'install', digest);
    let task = receipt;
    if (!task) {
      await this.metadata.requireSupportedJava(input.mcVersionId);
      // Queueing and metadata reads can outlive the originating web session. Recheck
      // synchronously before sending the durable acceptance, never from the running job.
      if (beforeAccept) beforeAccept(await this.storage.readInstallation());
      if (this.closed) throw new InstallerError('INSTALL_FAILED');
      task = await this.storage.accept(input.rootId, requestId, 'install', digest);
    }
    if (this.live.has(task.taskId) || await this.reconcileSaved(input, task)) return { taskId: task.taskId };
    // A rejection for a duplicate name has a failed task and no instance.
    // Recheck the name below so an identical request still receives NAME_CONFLICT.
    if (receipt && task.execution.state !== 'failed') {
      await reconcileBareReceipt(this.storage, task);
      return { taskId: task.taskId };
    }
    const index = await this.storage.readInstances();
    if (index?.data.items.some(item => item.rootId === input.rootId && !['failed', 'cancelled'].includes(item.state) && item.displayName.toLowerCase() === input.displayName.toLowerCase())) {
      if (task.execution.state === 'queued') {
        let rejected = await this.storage.update(task.ownerId, task.taskId, task.execution.revision, controlTask(task.execution, 'start').execution);
        rejected = await this.storage.update(task.ownerId, task.taskId, rejected.execution.revision, applyWorkerEvent(rejected.execution, { kind: 'failed', attempt: rejected.execution.attempt, sequence: 1 }).execution);
        await this.storage.update(task.ownerId, task.taskId, rejected.execution.revision, applyWorkerEvent(rejected.execution, { kind: 'cleaned', attempt: rejected.execution.attempt, sequence: 2 }).execution);
      }
      throw new InstallerError('NAME_CONFLICT');
    }
    if (!isDeepStrictEqual(task.execution, createExecution())) throw new InstallerError('NEEDS_RECOVERY');
    const instanceId = installIdentity(task.taskId, 'instance');
    const record: InstanceRecord = { formatVersion: 2, loader: input.loader ?? { kind: 'vanilla' }, summary: { ...seed, instanceId, taskId: task.taskId }, phase: 'reserved' };
    try {
      await this.storage.writeInstance(instanceId, 0, record);
      await this.index(record.summary);
    } catch (error) {
      // Either write may have committed before its reply was lost. Only a
      // matching record read back from storage proves that a reservation exists.
      if (!await this.reconcileSaved(input, task)) await reconcileBareReceipt(this.storage, task);
      throw error;
    }
    const live: LiveInstall = { task, stage: 'metadata', controller: new AbortController(), done: Promise.resolve(), changes: Promise.resolve() };
    this.live.set(task.taskId, live);
    live.done = this.perform(record, live, runtime, pack).finally(() => { this.live.delete(task.taskId); });
    void live.done.catch(() => {}); return { taskId: task.taskId };
  }
  private change(live: LiveInstall, transform: (current: Execution) => Execution): Promise<void> {
    const changed = live.changes.then(async () => {
      const next = transform(live.task.execution); if (next.revision === live.task.execution.revision) return;
      try { live.task = await this.storage.update(live.task.ownerId, live.task.taskId, live.task.execution.revision, next); }
      catch (error) { live.failure = error; live.controller.abort(); throw error; }
    });
    live.changes = changed.catch(() => {}); return changed;
  }
  private event(live: LiveInstall, event: Omit<WorkerEvent, 'attempt' | 'sequence'>): Promise<void> {
    return this.change(live, current => applyWorkerEvent(current, { ...event, attempt: current.attempt, sequence: current.lastSequence + 1 } as WorkerEvent).execution);
  }
  /** Reconciles summary mirrors conservatively after repository recovery; it never steals a stale store owner. */
  initialize(): Promise<void> {
    const operation = this.admissionTail.then(async () => {
      if (this.closed || this.live.size) throw new InstallerError('INSTALL_FAILED');
      await reconcileInstallIndex(this.storage);
    });
    this.admissionTail = operation.catch(() => {});
    return operation;
  }
  /** Lists persisted summaries; unfinished installs never become ready merely because download bytes exist. */
  async list(rootId: string): Promise<InstanceSummary[]> { return (await this.storage.readInstances())?.data.items.filter(item => item.rootId === rootId) ?? []; }
  /** Projects loader identity only after checking each authoritative private record. */
  async listV2(rootId: string): Promise<InstanceV2Summary[]> {
    const result: InstanceV2Summary[] = [];
    for (const summary of await this.list(rootId)) {
      const record = await this.storage.readInstance(summary.instanceId);
      if (!record || record.data.summary.rootId !== rootId || !record.data.loader || summary.isolation === 'inherit') throw new InstallerError('NEEDS_RECOVERY');
      result.push({ instanceId: summary.instanceId, displayName: summary.displayName, minecraftVersion: summary.mcVersionId,
        loader: record.data.loader, isolation: summary.isolation, state: summary.state, revision: summary.revision });
    }
    return result;
  }
  private taskView(rootId: string, taskId: string, stored: StoredTask | undefined, instance?: InstanceSummary): InstallTaskView {
    const live = this.live.get(taskId);
    const task = live?.task ?? stored;
    if (!task || task.taskId !== taskId || task.ownerId !== rootId || task.kind !== 'install') throw new InstallerError('INSTANCE_NOT_FOUND');
    return { task, stage: live?.stage ?? (task.execution.state === 'completed' ? 'completed' : instance?.state ?? task.execution.state), ...(instance ? { instance } : {}) };
  }

  /** Joins only indexed installations, preserving index order and the current phase of live tasks. */
  async listTasks(rootId: string): Promise<InstallTaskView[]> {
    const instances = new Map<string, InstanceSummary>();
    for (const item of await this.list(rootId)) if (!instances.has(item.taskId)) instances.set(item.taskId, item);
    const tasks = new Map<string, StoredTask>();
    let after: string | undefined;
    while (tasks.size < instances.size) {
      const page = await this.storage.listTasks(rootId, 'install', after);
      for (const task of page) if (instances.has(task.taskId)) tasks.set(task.taskId, task);
      if (page.length < TASK_PAGE_SIZE) break;
      after = page.at(-1)!.taskId;
    }
    return [...instances].map(([id, item]) => this.taskView(rootId, id, tasks.get(id), item));
  }

  /** Returns the current task plus a redacted phase; this API contains no paths or raw upstream documents. */
  async task(rootId: string, taskId: string): Promise<InstallTaskView> {
    const task = this.live.get(taskId)?.task ?? await this.storage.get(rootId, taskId);
    if (!task || task.ownerId !== rootId || task.kind !== 'install') throw new InstallerError('INSTANCE_NOT_FOUND');
    const instance = (await this.list(rootId)).find(item => item.taskId === taskId);
    return this.taskView(rootId, taskId, task, instance);
  }
  /** Cancellation is durably requested before aborting owned consumers; commit cannot be undone. */
  async cancel(rootId: string, taskId: string): Promise<void> {
    const live = this.live.get(taskId);
    if (!live) {
      if ((await this.storage.get(rootId, taskId))?.execution.state === 'completed') throw new InstallerError('CANCEL_TOO_LATE');
      throw new InstallerError('INVALID_TASK_STATE');
    }
    if (live.task.ownerId !== rootId) throw new InstallerError('INVALID_TASK_STATE');
    await this.change(live, current => {
      // Failure owns cleanup once its transition wins the queue. The live entry
      // survives until the instance, index and any attached pack have settled.
      if (current.state === 'failing' || current.state === 'failed') throw new InstallerError('INVALID_TASK_STATE');
      const transition = controlTask(current, 'cancel');
      if (transition.rejected) throw new InstallerError(transition.rejected === 'CANCEL_TOO_LATE' ? 'CANCEL_TOO_LATE' : 'INVALID_TASK_STATE');
      return transition.execution;
    }); live.controller.abort();
  }
  private async perform(initial: InstanceRecord, live: LiveInstall, runtime: InstallRuntime, pack?: AttachedPackFiles): Promise<void> {
    let record = initial;
    const check = (): void => { if (live.failure) throw live.failure; if (live.controller.signal.aborted) throw new InstallerError('CANCELLED'); };
    try {
      await this.change(live, current => controlTask(current, 'start').execution); check();
      const environment = { os: 'windows' as const, arch: 'x64' as const, osVersion: release(), features: {} };
      let prepared: PreparedInstallMetadata | PreparedLoaderMetadata | PreparedInstallerMetadata; let processorWorkspace: string | undefined;
      if (!record.loader || record.loader.kind === 'vanilla') prepared = await this.metadata.prepare(record.summary.mcVersionId, environment);
      else if (record.loader.kind === 'forge' || record.loader.kind === 'neoforge') {
        if (!this.installerPreparation || !this.processorJava) throw new InstallerError('INSTALL_FAILED');
        live.stage = 'installer';
        const result = await this.installerPreparation.prepare(record.loader.kind, record.summary.mcVersionId, record.loader.version, environment,
          installIdentity(record.summary.instanceId, 'loader-installer'), { ...runtime, extractor: runtime.installerExtractor }, live.controller.signal);
        prepared = result.metadata; processorWorkspace = result.workspace;
      }
      else {
        if ((record.loader.kind !== 'fabric' && record.loader.kind !== 'quilt') || !this.loaderMetadata) throw new InstallerError('INSTALL_FAILED');
        prepared = await this.loaderMetadata.prepare(record.loader.kind, record.summary.mcVersionId, record.loader.version, environment, live.controller.signal);
      }
      prepared = { ...prepared, plan: aliasAssetViews(prepared.plan, prepared.version) };
      check();
      const loader: { loader?: PersistedLoaderMetadata } = isInstallerMetadata(prepared) ? { loader: prepared.loader }
        : 'loader' in prepared ? { loader: { kind: prepared.loader.kind, version: prepared.loader.version,
        profileBody: prepared.loader.profileBody, profileSourceUrl: prepared.loader.profileEvidence.sourceUrl,
        profileSha256: prepared.loader.profileEvidence.sha256, libraries: prepared.loader.libraries.libraries } } : {};
      record = await this.save(record, 'prepared', { metadata: { versionDocuments: prepared.versionDocuments, metadataSha1ByVersion: prepared.metadataSha1ByVersion,
        assetIndexBody: prepared.assetIndexBody, environment, ...loader } });
      live.stage = 'downloading'; let lastProgress = 0;
      const downloaded = await runtime.downloads.run(prepared, { signal: live.controller.signal,
        consumerId: id => installIdentity(record.summary.instanceId, id), onProgress: value => {
          live.progress = value;
          if (!live.progressWrite && Date.now() - lastProgress >= 100) {
            lastProgress = Date.now(); live.progressWrite = this.event(live, { kind: 'progress', bytesDone: value.verifiedBytes, bytesTotal: value.totalBytes } as WorkerEvent)
              .finally(() => { delete live.progressWrite; }); void live.progressWrite.catch(() => {});
          }
        } });
      await live.progressWrite; check();
      record = await this.save(record, 'downloaded', { objects: Object.fromEntries(downloaded.objects) });
      if (isInstallerMetadata(prepared)) {
        if (!processorWorkspace || !this.processorJava) throw new InstallerError('INSTALL_FAILED');
        live.stage = 'processors';
        const executable = await this.processorJava(prepared.loader.kind === 'forge' ? 17 : 21,
          installIdentity(record.summary.instanceId, 'processor-java'), live.controller.signal); check();
        const processors = await processInstallerWorkspace(prepared, downloaded, processorWorkspace, executable,
          installIdentity(record.summary.instanceId, 'mojang-mappings'), this.entry, runtime, live.controller.signal); check();
        const metadata = record.metadata!;
        record = await this.save(record, 'downloaded', { metadata: { ...metadata, loader: { ...prepared.loader, processors } } });
      }
      await this.event(live, { kind: 'progress', bytesDone: prepared.plan.totalBytes, bytesTotal: prepared.plan.totalBytes } as WorkerEvent);
      if (pack?.stage) { await pack.stage(live.controller.signal); check(); }
      await this.event(live, { kind: 'transferred' }); live.stage = 'materializing';
      const work = this.fileTail.then(async () => {
        check(); const directories = await prepareInstanceDirectories(runtime.dataDirectory, record.summary, prepared);
        const inherited = new Map<string, { digest: string; mode: 'copy' | 'symlink' }>();
        for (const item of await this.list(record.summary.rootId)) {
          if (item.instanceId === record.summary.instanceId) continue;
          const previous = (await this.storage.readInstance(item.instanceId))?.data;
          for (const receipt of previous?.receipts ?? []) {
            if (receipt.area === 'version' && receipt.path === 'client.jar' && previous?.phase === 'ready') {
              const previousLayout = instanceGameLayout(runtime.dataDirectory, previous.summary, restoreInstallMetadata(previous));
              if (path.resolve(previousLayout.jar).toLowerCase() !== path.resolve(directories.layout.jar).toLowerCase()) continue;
            } else if (receipt.area !== 'assets' && receipt.area !== 'libraries') continue;
            const object = previous?.objects?.[receipt.artifactId]; if (object) inherited.set(`${receipt.area}:${receipt.path.toLowerCase()}`, { digest: object.digest, mode: receipt.mode });
          }
        }
        // Check every unknown existing entry before persisting this operation's materialization intent.
        for (const view of prepared.plan.views) {
          check(); const target = viewTarget(directories, view); const object = downloaded.objects.get(view.artifactId)!;
          try {
            await lstat(path.join(target.directory, target.relative));
            if (inherited.get(`${view.area}:${view.path.toLowerCase()}`)?.digest !== object.digest) throw new InstallerError('NEEDS_RECOVERY');
          } catch (error) { if (!hasCode(error, 'ENOENT')) throw error; }
        }
        record = await this.save(record, 'materializing', { receipts: [] });
        for (const view of prepared.plan.views) {
          check(); const artifact = prepared.plan.artifacts.find(item => item.artifactId === view.artifactId)!;
          const object = downloaded.objects.get(view.artifactId)!; const target = viewTarget(directories, view);
          const previous = inherited.get(`${view.area}:${view.path.toLowerCase()}`);
          const receipt = await runtime.views.materialize(target.directory, target.relative, artifactSpec(artifact), object, { mode: 'prefer-link', signal: live.controller.signal,
            ...(previous ? { existing: { relativePath: target.relative, objectDigest: previous.digest, size: object.size, mode: previous.mode } } : {}) });
          record.receipts!.push({ ...view, mode: receipt.mode });
          if (record.receipts!.length % 64 === 0) record = await this.save(record, 'materializing');
        }
        record = await this.save(record, 'materializing'); check();
        const processorEvidence = record.metadata?.loader;
        if (processorEvidence?.kind === 'forge' || processorEvidence?.kind === 'neoforge') {
          if (!processorWorkspace || !processorEvidence.processors) throw new InstallerError('NEEDS_RECOVERY');
          await publishProcessorOutputs(processorWorkspace, directories.libraries, processorEvidence.processors, runtime.hashes, live.controller.signal); check();
        }
        const archives = prepared.plan.natives.map(native => {
          const object = downloaded.objects.get(native.artifactId)!;
          return { file: path.join(runtime.dataDirectory, 'store', 'objects', 'sha256', object.digest.slice(0, 2), object.digest), sha256: object.digest, size: object.size, exclude: native.exclude };
        });
        await prepareInstanceNatives(directories.layout.versionDirectory, archives, runtime.extractor, runtime.hashes, live.controller.signal); check();
        for (const document of versionDocuments(directories.layout, prepared)) {
          await writeDerivedJson(document.file, document.data);
        }
        if (pack) { check(); await pack.publish(directories.layout.gameDirectory, live.controller.signal); check(); }
        await this.event(live, { kind: 'verified' });
        // Cancellation and verification share the change queue. A late verified event is
        // deliberately ignored by the task machine and grants no permission to publish.
        check();
        if (live.task.execution.state !== 'committing') {
          throw new InstallerError(live.task.execution.state === 'cancelling' ? 'CANCELLED' : 'NEEDS_RECOVERY');
        }
        live.stage = 'committing';
        const ready: InstanceRecord = { ...record, phase: 'ready', summary: { ...record.summary, state: 'ready', revision: record.summary.revision + 1 } };
        await writeDerivedJson(directories.layout.instanceJson, { schemaVersion: 1, revision: ready.summary.revision, data: ready });
        record = await this.save(record, 'ready'); await this.event(live, { kind: 'committed' }); live.stage = 'completed';
      });
      this.fileTail = work.catch(() => {}); await work;
    } catch (error) {
      const diagnosticCodes = ['CANCELLED', 'NEEDS_RECOVERY', 'INVALID_METADATA', 'UNTRUSTED_MANIFEST', 'CATALOG_UNAVAILABLE', 'NETWORK_FAILED', 'BAD_RESPONSE',
        'HASH_MISMATCH', 'INVALID_ARCHIVE', 'UNSAFE_ARCHIVE', 'ARCHIVE_LIMIT', 'ARCHIVE_IO', 'JAVA_INCOMPATIBLE', 'PROCESSOR_FAILED',
        'PROCESSOR_TIMEOUT', 'OUTPUT_LIMIT', 'OUTPUT_INVALID', 'INVALID_PROCESSOR_PLAN', 'INVALID_PROCESSOR_INPUT', 'INVALID_INSTALLER_METADATA'];
      const diagnostic = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        && diagnosticCodes.includes(error.code) ? error.code : 'INSTALL_FAILED';
      console.warn(JSON.stringify({ level: 'warn', event: 'instance-install-failed', stage: live.stage, code: diagnostic }));
      await live.progressWrite?.catch(() => {}); await live.changes;
      let cancelled = false;
      try {
        if (hasCode(error, 'NEEDS_RECOVERY') || live.failure) {
          record = await this.save(record, 'needsRecovery'); await this.change(live, current => controlTask(current, 'interrupted').execution);
        } else if (live.task.execution.state === 'committing') {
          record = await this.save(record, 'needsRecovery'); await this.event(live, { kind: 'failed' });
        } else {
          // Decide from the queued revision, including any cancellation already in flight.
          await this.change(live, current => {
            cancelled = hasCode(error, 'CANCELLED') || current.state === 'cancelling';
            return cancelled ? controlTask(current, 'cancel').execution
              : applyWorkerEvent(current, { kind: 'failed', attempt: current.attempt, sequence: current.lastSequence + 1 }).execution;
          });
          record = await this.save(record, cancelled ? 'cancelled' : 'failed'); await this.event(live, { kind: 'cleaned' });
        }
      } catch {
        live.stage = 'needsRecovery'; await this.change(live, current => controlTask(current, 'interrupted').execution).catch(() => {});
        throw new InstallerError('NEEDS_RECOVERY');
      }
      if (record.phase === 'needsRecovery') { live.stage = 'needsRecovery'; throw new InstallerError('NEEDS_RECOVERY'); }
      live.stage = cancelled ? 'cancelled' : 'failed'; throw new InstallerError(cancelled ? 'CANCELLED' : 'INSTALL_FAILED');
    } finally { await pack?.dispose?.().catch(() => {}); }
  }
  /** Cancels unfinished work, joins effects, then releases all object/hash/native owners before app shutdown. */
  close(): Promise<void> { this.closing ??= this.finishClose(); return this.closing; }
  private async finishClose(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.admissions.values()]);
    for (const live of this.live.values()) if (live.task.execution.state !== 'committing') await this.cancel(live.task.ownerId, live.task.taskId).catch(() => {});
    await Promise.allSettled([...this.live.values()].map(live => live.done));
    if (this.ownsArtifacts) await this.artifacts.close();
  }
}
