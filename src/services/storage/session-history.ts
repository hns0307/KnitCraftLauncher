import { parseGameSessions } from './game-sessions.js';
import type { SavedSession } from './game-sessions.js';
import type { RecordStore } from './records.js';
import { StorageError } from './files.js';

async function settled(store: RecordStore, item: SavedSession): Promise<boolean> {
  if (item.spawned && item.snapshot.state !== 'exited') return false;
  for (const id of [item.taskId, ...item.stopTaskIds]) {
    const task = await store.getTask(item.rootId, id);
    if (task && (task.kind !== (id === item.taskId ? 'launch' : 'stop') || !['completed', 'cancelled', 'failed'].includes(task.execution.state))) return false;
    if (id === item.taskId && !item.spawned && (!task || !['cancelled', 'failed'].includes(task.execution.state))) return false;
  }
  return true;
}

/** Write queryable launch and stop receipts before removing the oldest settled session from the active journal. */
export async function archiveGameSession(store: RecordStore, revision: number, protectedSessions: string[]) {
  const active = await store.read('game-sessions', parseGameSessions);
  if (!active || active.revision !== revision) throw new StorageError('REVISION_CONFLICT');
  const protectedIds = new Set(protectedSessions);
  const oldest = [...active.data.items].sort((a, b) => a.snapshot.startedAt.localeCompare(b.snapshot.startedAt));
  let item: SavedSession | undefined;
  for (const candidate of oldest) {
    if (!protectedIds.has(candidate.taskId) && await settled(store, candidate)) { item = candidate; break; }
  }
  if (!item) throw new StorageError('STORE_BUSY');
  const taskId = item.taskId;
  const ids = [taskId, ...item.stopTaskIds];
  for (const id of ids) {
    const key = 'session-history-' + id;
    const archive = await store.read(key, parseGameSessions);
    if (archive && archive.data.items[0]?.taskId !== item.taskId) throw new StorageError('NEEDS_RECOVERY');
    if (JSON.stringify(archive?.data.items[0]) !== JSON.stringify(item)) {
      await store.write(key, archive?.revision ?? 0, { items: [item] }, parseGameSessions);
    }
  }
  return store.write('game-sessions', revision, { items: active.data.items.filter(row => row.taskId !== taskId) }, parseGameSessions);
}
