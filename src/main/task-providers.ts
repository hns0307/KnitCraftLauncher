import { randomUUID } from 'node:crypto';
import { instanceFailure, InstanceContractError } from '../shared/contracts/instances.js';
import type { InstanceData, TaskSnapshot } from '../shared/contracts/instances.js';
import type { AdditionalTasks } from '../ipc/installer-adapter.js';
import type { TaskKind, StoredTask } from '../services/storage/tasks.js';
import type { StorageClient } from '../services/workers/storage-client.js';
import { downloadHistory } from '../services/resources/history.js';

export type ProviderTask = Exclude<TaskSnapshot['kind'], 'install'>;
type HistoricalTask = 'download' | 'mod-check' | 'mod-install';
const INACTIVE_KINDS: readonly HistoricalTask[] = ['download', 'mod-check', 'mod-install'];

function isHistorical(kind: TaskKind): kind is HistoricalTask {
  return INACTIVE_KINDS.some(item => item === kind);
}

function projectHistory(task: StoredTask, kind: HistoricalTask): TaskSnapshot {
  const { execution, taskId } = task;
  const state = ['completed', 'cancelled', 'failed'].includes(execution.state)
    ? execution.state as 'completed' | 'cancelled' | 'failed' : 'needsRecovery';
  const snapshot: TaskSnapshot = { taskId, kind, state, stage: state, revision: execution.revision, bytesDone: execution.bytesDone,
    ...(execution.bytesTotal === undefined ? {} : { bytesTotal: execution.bytesTotal }) };
  if (state === 'needsRecovery') {
    const failure = instanceFailure(randomUUID(), 'NEEDS_RECOVERY', randomUUID());
    if (!failure.ok) snapshot.error = failure.error;
  }
  return snapshot;
}

/** Business plugins own mutations. Task queries still read durable records for inactive providers. */
export class TaskProviders implements AdditionalTasks {
  private readonly providers = new Map<ProviderTask, { provider: AdditionalTasks; available(): boolean }>();
  constructor(private readonly repository: () => StorageClient | undefined) {}

  register(kinds: readonly ProviderTask[], provider: AdditionalTasks, available: () => boolean): () => void {
    if (kinds.some(kind => this.providers.has(kind))) throw new Error('DUPLICATE_TASK_PROVIDER');
    const binding = { provider, available };
    for (const kind of kinds) this.providers.set(kind, binding);
    return () => { for (const kind of kinds) if (this.providers.get(kind) === binding) this.providers.delete(kind); };
  }

  async get(root: string, taskId: string): Promise<InstanceData['tasks:get'] | undefined> {
    const task = await this.repository()?.get(root, taskId);
    if (!task) {
      const distribution = this.providers.get('distribution-install');
      return distribution?.available() ? distribution.provider.get(root, taskId) : undefined;
    }
    if (task.kind === 'install' || task.kind === 'java') return undefined;
    const binding = this.providers.get(task.kind);
    if (binding?.available()) return binding.provider.get(root, taskId);
    if (isHistorical(task.kind)) return { snapshot: projectHistory(task, task.kind) };
  }

  async list(root: string): Promise<TaskSnapshot[]> {
    const snapshot = new Map([...this.providers].filter(([, item]) => item.available()));
    const providers = new Set([...snapshot.values()].map(item => item.provider));
    const groups = await Promise.all([...providers].map(provider => provider.list(root)));
    const storage = this.repository();
    if (!storage) return groups.flat();
    const missing = INACTIVE_KINDS.filter(kind => !snapshot.has(kind));
    const history: TaskSnapshot[] = [];
    for (const kind of missing) {
      try {
        if (kind === 'download') {
          for (const task of await downloadHistory(storage, root)) history.push(projectHistory(task, kind));
          continue;
        }
        const index = kind === 'mod-check' ? (await storage.readModJobs())?.data : undefined;
        const items = kind === 'mod-install' ? (await storage.readModConfirmations()).map(item => item.task)
          : index?.rootId === root ? index.items : [];
        for (const item of items) {
          const task = await storage.get(root, item.taskId);
          if (task?.kind === kind) history.push(projectHistory(task, kind));
        }
      } catch {
        // A missing or unreadable optional index cannot hide tasks from active domains.
      }
    }
    return [...groups.flat(), ...history];
  }

  async cancel(root: string, taskId: string): Promise<void> {
    const task = await this.repository()?.get(root, taskId);
    if (!task || task.kind === 'install' || task.kind === 'java') throw new InstanceContractError('TASK_NOT_FOUND');
    const binding = this.providers.get(task.kind);
    if (!binding?.available()) throw new InstanceContractError('UNAVAILABLE');
    await binding.provider.cancel(root, taskId);
  }
}
