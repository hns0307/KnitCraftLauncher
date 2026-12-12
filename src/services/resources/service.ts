import { createHash, randomUUID } from 'node:crypto';
import { applyWorkerEvent, controlTask } from '../../core/task/machine.js';
import type { WorkerEvent } from '../../core/task/machine.js';
import { instanceFailure, InstanceContractError } from '../../shared/contracts/instances.js';
import type { InstanceData, TaskSnapshot } from '../../shared/contracts/instances.js';
import { RESOURCE_LIBRARY_LIMIT, ResourceContractError } from '../../shared/contracts/resources.js';
import type { ResourceData, ResourcePayloads, ResourceCode } from '../../shared/contracts/resources.js';
import type { ResourceRecord } from '../storage/resources.js';
import type { StoredTask } from '../storage/tasks.js';
import type { StorageClient } from '../workers/storage-client.js';
import type { InstallerService } from '../install/installer.js';
import type { AdditionalTasks } from '../../ipc/installer-adapter.js';
import { ModrinthClient } from './modrinth.js';
import { hasCode } from '../storage/files.js';
import { unpublished, verifiedPublication } from './publication.js';
import { archivable, archiveCandidates, downloadHistory } from './history.js';

interface Job { task: StoredTask; controller: AbortController; done: Promise<void>; tail: Promise<void>; lastProgress: number; commitRequested: boolean }
type ResourceStorage = Pick<StorageClient, 'readInstallation' | 'readResources' | 'writeResources' | 'accept' | 'findAccepted' | 'get' | 'listTasks' | 'update'>;
const terminal = (state: string): boolean => ['completed', 'failed', 'cancelled', 'needsRecovery'].includes(state);
function resourceDownloadFailure(error: unknown): ResourceCode {
  if (hasCode(error, 'ENOSPC') || hasCode(error, 'DISK_FULL')) return 'DISK_FULL';
  if (['DISK_PERMISSION', 'EACCES', 'EPERM'].some(code => hasCode(error, code))) return 'DISK_PERMISSION';
  if (['VIEW_CONFLICT', 'NEEDS_RECOVERY'].some(code => hasCode(error, code))) return 'NEEDS_RECOVERY';
  for (const code of ['HASH_MISMATCH', 'TIMEOUT', 'RETRY_LATER', 'NETWORK_FAILED'] as const) if (hasCode(error, code)) return code;
  return hasCode(error, 'BAD_RESPONSE') ? 'NETWORK_FAILED' : 'UNAVAILABLE';
}
/** Resource tasks use existing SQLite acceptance, object trust, transport and JSON commit recovery. */
export class ResourceService implements AdditionalTasks {
  private readonly jobs = new Map<string, Job>();
  private interrupted = new Set<string>();
  private admissions: Promise<void> = Promise.resolve();
  private indexTail: Promise<void> = Promise.resolve();
  private closed = false;
  constructor(private readonly storage: ResourceStorage, private readonly installer: Pick<InstallerService, 'transferResource' | 'materializeResource'>
    & Partial<Pick<InstallerService, 'verifiedResourceFile'>>,
    readonly client = new ModrinthClient()) {}
  private async root(): Promise<string> { const root = await this.storage.readInstallation(); if (!root) throw new ResourceContractError('ROOT_UNAVAILABLE'); return root.data.rootId; }
  private async records(root: string): Promise<ResourceRecord[]> {
    const record = await this.storage.readResources(); if (record && record.data.rootId !== root) throw new ResourceContractError('NEEDS_RECOVERY'); return record?.data.items ?? [];
  }
  private save(root: string, item: ResourceRecord, archive?: ReadonlySet<string>): Promise<void> {
    const pending = this.indexTail.then(async () => {
      const current = await this.storage.readResources(); if (current && current.data.rootId !== root) throw new ResourceContractError('NEEDS_RECOVERY');
      const items = current?.data.items ?? [];
      const keep = items.filter(r => r.taskId !== item.taskId && !archive?.has(r.taskId));
      await this.storage.writeResources(current?.revision ?? 0, { rootId: root, items: [...keep, item] });
    }); this.indexTail = pending.then(() => {}, () => {}); return pending;
  }
  /** Reconcile the SQLite recovery state with the index and private publication, without replaying downloads. */
  async initialize(): Promise<void> {
    const registration = await this.storage.readInstallation(); if (!registration) return;
    const index = await this.storage.readResources(); if (!index) return;
    const { rootId, items } = index.data;
    if (rootId !== registration.data.rootId) throw new ResourceContractError('NEEDS_RECOVERY');
    const updates: { task: StoredTask; state: 'completed' | 'needsRecovery' }[] = [];
    const changed = new Map<string, ResourceRecord>();
    const interrupted = new Set<string>();
    for (const item of items) {
      const task = await this.storage.get(rootId, item.taskId);
      if (!task || task.kind !== 'download') throw new ResourceContractError('NEEDS_RECOVERY');
      const current = task.execution;
      if (current.state === 'completed' || current.state === 'failed' || current.state === 'cancelled') {
        if (item.downloaded !== (current.state === 'completed')) throw new ResourceContractError('NEEDS_RECOVERY');
        continue;
      }
      // Only a committed index includes the object reference. A file alone never authorizes adoption.
      if ((current.state === 'committing' || current.state === 'needsRecovery') && current.attempt > 0
        && (item.downloaded || item.errorCode === 'NEEDS_RECOVERY') && await verifiedPublication(this.installer, registration.data, item)) {
        if (!item.downloaded) {
          const restored = { ...item, downloaded: true }; delete restored.errorCode;
          changed.set(item.taskId, restored);
        }
        updates.push({ task, state: 'completed' });
        continue;
      }
      // Retain the object and source proof for a later recheck, but do not offer this receipt to other plugins.
      if (item.downloaded) changed.set(item.taskId, { ...item, downloaded: false, errorCode: 'NEEDS_RECOVERY' });
      interrupted.add(item.taskId);
      if (current.state !== 'needsRecovery') updates.push({ task, state: 'needsRecovery' });
    }
    // Make at most one index commit, before acknowledging completions. A lost reply can be rechecked on the next open.
    if (changed.size) await this.storage.writeResources(index.revision, { rootId, items: items.map(item => changed.get(item.taskId) ?? item) });
    for (const { task, state } of updates) await this.storage.update(rootId, task.taskId, task.execution.revision,
      { ...task.execution, state, revision: task.execution.revision + 1 });
    this.interrupted = interrupted;
  }
  /** Public library has no paths, URLs, identity UUIDs or private object metadata. */
  async library(): Promise<ResourceData['resources:library']> {
    const root = await this.storage.readInstallation(); if (!root) throw new ResourceContractError('ROOT_UNAVAILABLE');
    const items = await this.records(root.data.rootId);
    const result: ResourceData['resources:library']['items'] = [];
    const key = (item: ResourceRecord) => `${item.projectId}:${item.versionId}:${item.fileId}`;
    const published = new Set(items.filter(item => item.downloaded && !this.interrupted.has(item.taskId)).map(key));
    for (const item of items) {
      const { fileId, taskId, projectId, versionId, kind, title, versionName, filename, size, downloaded, errorCode } = item;
      const entry = { fileId, taskId, projectId, versionId, kind, title, versionName, filename, size, downloaded, ...(errorCode ? { errorCode } : {}) };
      if (this.interrupted.has(item.taskId)) {
        result.push({ ...entry, downloaded: false, retryable: !published.has(key(item)) && await unpublished(root.data.dataDirectory, item) });
      } else result.push(entry);
    }
    return { items: result };
  }
  /** Serial admission makes repeated request IDs converge on one durable task. */
  download(requestId: string, input: ResourcePayloads['resources:download']): Promise<{ taskId: string }> {
    const result = this.admissions.then(() => this.admit(requestId, input)); this.admissions = result.then(() => {}, () => {}); return result;
  }
  private async admit(requestId: string, input: ResourcePayloads['resources:download']): Promise<{ taskId: string }> {
    if (this.closed) throw new ResourceContractError('UNAVAILABLE');
    const root = await this.root(); const entries = await this.records(root);
    const digest = createHash('sha256').update(JSON.stringify({ projectId: input.projectId, versionId: input.versionId, fileId: input.fileId })).digest('hex');
    const accepted = await this.storage.findAccepted(root, requestId.toLowerCase(), 'download', digest);
    if (accepted && (archivable(accepted) || entries.some(item => item.taskId === accepted.taskId))) return { taskId: accepted.taskId };
    if (accepted && (accepted.execution.state !== 'queued' || accepted.execution.attempt !== 0)) throw new ResourceContractError('NEEDS_RECOVERY');
    const existing = entries.find(item => item.projectId === input.projectId && item.versionId === input.versionId && item.spec.expected.digest === input.fileId
      && (item.downloaded && !this.interrupted.has(item.taskId) || this.jobs.has(item.taskId)));
    if (existing) return { taskId: existing.taskId };
    const interrupted = entries.filter(item => this.interrupted.has(item.taskId) && item.projectId === input.projectId
      && item.versionId === input.versionId && item.fileId === input.fileId);
    if (interrupted.length) {
      const registration = await this.storage.readInstallation();
      for (const item of interrupted) if (registration?.data.rootId !== root || !await unpublished(registration.data.dataDirectory, item)) throw new ResourceContractError('NEEDS_RECOVERY');
    }
    const protectedTask = (id: string) => this.jobs.has(id) || this.interrupted.has(id);
    // Reject a genuinely full library without a network request. Recheck before admission because
    // a file or a previously active task may have changed while awaiting remote metadata.
    if (entries.length >= RESOURCE_LIBRARY_LIMIT) await archiveCandidates(this.storage, root, entries, protectedTask, 'preflight');
    if (this.jobs.size >= 4) throw new ResourceContractError('UNAVAILABLE');
    const selected = await this.client.select(input);
    const archive = await archiveCandidates(this.storage, root, entries, protectedTask, 'admit');
    const task = await this.storage.accept(root, requestId.toLowerCase(), 'download', digest);
    if (entries.some(item => item.taskId === task.taskId)) return { taskId: task.taskId };
    const record: ResourceRecord = { fileId: input.fileId, taskId: task.taskId, projectId: input.projectId, versionId: input.versionId, kind: selected.kind,
      title: selected.title, versionName: selected.version.name, filename: selected.filename, size: selected.spec.expected.size, downloaded: false, spec: selected.spec };
    await this.save(root, record, archive);
    const job: Job = { task, controller: new AbortController(), done: Promise.resolve(), tail: Promise.resolve(), lastProgress: 0, commitRequested: false };
    this.jobs.set(task.taskId, job);
    job.done = this.perform(root, record, job).finally(() => { this.jobs.delete(task.taskId); });
    // Failures remain observable via the durable task; shutdown also joins every active operation.
    void job.done.catch(() => {});
    return { taskId: task.taskId };
  }
  private transition(job: Job, event: Omit<WorkerEvent, 'attempt' | 'sequence'> | { kind: 'progress'; bytesDone: number; bytesTotal: number }): Promise<void> {
    const pending = job.tail.then(async () => {
      const next = applyWorkerEvent(job.task.execution, { ...event, attempt: job.task.execution.attempt, sequence: job.task.execution.lastSequence + 1 } as WorkerEvent).execution;
      if (next !== job.task.execution) job.task = await this.storage.update(job.task.ownerId, job.task.taskId, job.task.execution.revision, next);
    }); job.tail = pending; return pending;
  }
  private async perform(root: string, record: ResourceRecord, job: Job): Promise<void> {
    try {
      job.task = await this.storage.update(root, job.task.taskId, job.task.execution.revision, controlTask(job.task.execution, 'start').execution);
      const object = await this.installer.transferResource(record.spec, job.task.taskId, { signal: job.controller.signal, onProgress: (bytesDone, bytesTotal) => {
        if (Date.now() - job.lastProgress < 300 && bytesDone !== bytesTotal) return; job.lastProgress = Date.now();
        void this.transition(job, { kind: 'progress', bytesDone, bytesTotal }).catch(() => { job.controller.abort(); });
      } });
      await job.tail;
      if (job.controller.signal.aborted) throw new ResourceContractError('UNAVAILABLE');
      await this.transition(job, { kind: 'transferred' });
      // Claim the commit boundary synchronously with the abort check. The worker may persist the
      // transition long before its reply arrives, so the cached snapshot cannot arbitrate a cancel.
      if (job.controller.signal.aborted) throw new ResourceContractError('UNAVAILABLE');
      job.commitRequested = true;
      await this.transition(job, { kind: 'verified' });
      if (job.task.execution.state !== 'committing') throw new ResourceContractError('NEEDS_RECOVERY');
      await this.installer.materializeResource(record, object);
      await this.save(root, { ...record, downloaded: true, object });
      await this.transition(job, { kind: 'committed' });
    } catch (error) {
      await job.tail.catch(() => {});
      const known = ['INVALID_TRANSFER', 'NETWORK_FAILED', 'BAD_RESPONSE', 'TIMEOUT', 'CANCELLED', 'DISK_FULL', 'DISK_PERMISSION', 'TRANSFER_IO', 'RETRY_LATER', 'TRANSFER_BUSY', 'HASH_MISMATCH', 'NEEDS_RECOVERY', 'INVALID_CONSUMER', 'QUEUE_FULL', 'WORKER_FAILED'];
      const detail = known.find(code => hasCode(error, code)) ?? 'UNAVAILABLE';
      const persisted = (await this.records(root)).find(item => item.taskId === record.taskId);
      if (job.commitRequested) {
        const actual = await this.storage.get(root, job.task.taskId);
        if (!actual || actual.kind !== 'download') throw new ResourceContractError('NEEDS_RECOVERY');
        job.task = actual;
        if (actual.execution.state === 'completed' && persisted?.downloaded) return;
      }
      const cancelled = job.controller.signal.aborted && !hasCode(error, 'HASH_MISMATCH');
      if (!cancelled) {
        console.warn(JSON.stringify({ level: 'warn', event: 'resource-download-failed', code: detail }));
        if (!persisted?.downloaded) await this.save(root, { ...record, errorCode: resourceDownloadFailure(error) });
      }
      const state = job.task.execution.state;
      if (state === 'committing') {
        this.interrupted.add(record.taskId);
        job.task = await this.storage.update(root, job.task.taskId, job.task.execution.revision, controlTask(job.task.execution, 'interrupted').execution);
      } else if (cancelled) {
        if (state !== 'cancelling') job.task = await this.storage.update(root, job.task.taskId, job.task.execution.revision, controlTask(job.task.execution, 'cancel').execution);
        job.tail = Promise.resolve(); await this.transition(job, { kind: 'cleaned' });
      } else {
        job.tail = Promise.resolve(); await this.transition(job, { kind: 'failed' }); await this.transition(job, { kind: 'cleaned' });
      }
    }
  }
  hasLiveTasks(): boolean { return this.jobs.size > 0; }

  async get(root: string, taskId: string): Promise<InstanceData['tasks:get'] | undefined> {
    const id = taskId.toLowerCase();
    const indexed = (await this.records(root)).some(item => item.taskId === id);
    const task = this.jobs.get(id)?.task ?? await this.storage.get(root, id);
    if (!indexed && (!task || !archivable(task))) return undefined;
    if (!task || task.kind !== 'download' || task.ownerId !== root) throw new InstanceContractError('TASK_NOT_FOUND');
    return this.taskView(task);
  }
  private taskView(task: StoredTask): InstanceData['tasks:get'] {
    const e = task.execution; const snapshot: TaskSnapshot = { taskId: task.taskId, kind: 'download', state: e.state,
      stage: e.state === 'completed' ? 'completed' : e.state === 'cancelled' ? 'cancelled' : e.state === 'failed' || e.state === 'failing' ? 'failed' : e.state === 'needsRecovery' ? 'needsRecovery' : e.state === 'committing' ? 'committing' : 'downloading',
      revision: e.revision, bytesDone: e.bytesDone, ...(e.bytesTotal === undefined ? {} : { bytesTotal: e.bytesTotal }) };
    if (['failed', 'needsRecovery'].includes(e.state)) { const fail = instanceFailure(randomUUID(), e.state === 'needsRecovery' ? 'NEEDS_RECOVERY' : 'UNAVAILABLE', randomUUID()); if (!fail.ok) snapshot.error = fail.error; }
    return { snapshot };
  }
  async list(root: string): Promise<TaskSnapshot[]> {
    return (await downloadHistory(this.storage, root)).map(task => this.taskView(this.jobs.get(task.taskId)?.task ?? task).snapshot);
  }
  async cancel(root: string, taskId: string): Promise<void> {
    if (!(await this.records(root)).some(item => item.taskId === taskId)) throw new InstanceContractError('TASK_NOT_FOUND');
    const job = this.jobs.get(taskId);
    if (!job) {
      const task = await this.storage.get(root, taskId);
      if (task?.kind === 'download' && ['committing', 'completed'].includes(task.execution.state)) throw new InstanceContractError('CANCEL_TOO_LATE');
      throw new InstanceContractError('INVALID_TASK_STATE');
    }
    if (job.commitRequested) throw new InstanceContractError('CANCEL_TOO_LATE');
    if (terminal(job.task.execution.state) || job.task.execution.state === 'failing') throw new InstanceContractError('INVALID_TASK_STATE');
    job.controller.abort(); await job.done;
    if (job.task.execution.state !== 'cancelled') throw new InstanceContractError('INVALID_TASK_STATE');
  }
  /** Stops admissions and joins cancelled transfers before the shared object owner closes. */
  async close(): Promise<void> { this.closed = true; await this.admissions; for (const job of this.jobs.values()) if (!job.commitRequested) job.controller.abort(); await Promise.allSettled([...this.jobs.values()].map(j => j.done)); await this.indexTail; }
}
