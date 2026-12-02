import type { GameSessions } from '../storage/game-sessions.js';
import type { StorageClient } from '../workers/storage-client.js';

/** Resolve old unspawned intents against the owning SQLite task. Filesystem leases are checked independently. */
export async function blocksInstanceWrite(sessions: GameSessions | undefined, storage: Partial<Pick<StorageClient, 'get'>>,
  rootId: string, instanceId: string): Promise<boolean> {
  for (const item of sessions?.items ?? []) {
    if (item.rootId !== rootId || item.snapshot.instanceId !== instanceId || item.snapshot.state === 'exited') continue;
    if (item.spawned || item.snapshot.state !== 'unknown') return true;
    const task = await storage.get?.(rootId, item.taskId);
    if (!task || task.taskId !== item.taskId || task.ownerId !== rootId || task.kind !== 'launch'
      || (task.execution.state !== 'failed' && task.execution.state !== 'cancelled')) return true;
  }
  return false;
}
