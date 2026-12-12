import { RESOURCE_LIBRARY_LIMIT, ResourceContractError, ResourceLibraryFullError } from '../../shared/contracts/resources.js';
import type { ResourceRecord } from '../storage/resources.js';
import { TASK_PAGE_SIZE } from '../storage/tasks.js';
import type { StoredTask } from '../storage/tasks.js';
import type { StorageClient } from '../workers/storage-client.js';
import { unpublished } from './publication.js';

// Reserve a small, evictable retry history for the UI. SQLite keeps every task and request.
const RECENT_ATTEMPTS = 8;

/** Only these terminal states can lose their index entry while retaining their task identity. */
export function archivable(task: StoredTask): boolean {
  return task.kind === 'download' && (task.execution.state === 'failed' || task.execution.state === 'cancelled');
}

/** Plan a single CAS replacement. Never remove files or discard a possible publication or interrupted task. */
export async function archiveCandidates(storage: Pick<StorageClient, 'get' | 'readInstallation'>, root: string,
  entries: readonly ResourceRecord[], protectedTask: (taskId: string) => boolean, phase: 'preflight' | 'admit'): Promise<Set<string>> {
  const remove = new Set<string>();
  const candidates = entries.filter(item => !item.downloaded && !item.object && !protectedTask(item.taskId));
  const needed = phase === 'preflight' ? 1 : Math.max(entries.length - RESOURCE_LIBRARY_LIMIT + 1, candidates.length - RECENT_ATTEMPTS + 1);
  if (needed <= 0) return remove;
  const registration = await storage.readInstallation();
  if (registration?.data.rootId !== root) throw new ResourceContractError('ROOT_UNAVAILABLE');
  for (const item of candidates) {
    const task = await storage.get(root, item.taskId);
    if (!task || task.kind !== 'download') throw new ResourceContractError('NEEDS_RECOVERY');
    if (archivable(task) && await unpublished(registration.data.dataDirectory, item)) remove.add(item.taskId);
    if (remove.size === needed) break;
  }
  if (entries.length - remove.size >= RESOURCE_LIBRARY_LIMIT) throw new ResourceLibraryFullError();
  return remove;
}

/** Keep indexed tasks in library order and append compacted terminal history from the same owner's SQLite rows. */
export async function downloadHistory(storage: Pick<StorageClient, 'readResources' | 'listTasks'>, root: string): Promise<StoredTask[]> {
  const index = await storage.readResources();
  if (!index) return [];
  if (index.data.rootId !== root) throw new ResourceContractError('NEEDS_RECOVERY');
  const indexed = new Map<string, StoredTask | undefined>(index.data.items.map(item => [item.taskId, undefined]));
  const history: StoredTask[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await storage.listTasks(root, 'download', after);
    for (const task of page) {
      if (indexed.has(task.taskId)) indexed.set(task.taskId, task);
      else if (archivable(task)) history.push(task);
    }
    if (page.length < TASK_PAGE_SIZE) break;
    after = page.at(-1)!.taskId;
  }
  const tasks = [...indexed.values()].map(task => {
    if (!task) throw new ResourceContractError('NEEDS_RECOVERY');
    return task;
  });
  return tasks.concat(history);
}
