import type { SessionSnapshot } from '../shared/contracts/game.js';

/** IPC clones each reply. Retain the projection only when every public field and its position match. */
export function sameSessionList(previous: readonly SessionSnapshot[], next: readonly SessionSnapshot[]): boolean {
  if (previous.length !== next.length) return false;
  return previous.every((item, index) => {
    const other = next[index];
    return other !== undefined && item.sessionId === other.sessionId && item.instanceId === other.instanceId
      && item.state === other.state && item.revision === other.revision
      && item.startedAt === other.startedAt && item.exitCode === other.exitCode;
  });
}
