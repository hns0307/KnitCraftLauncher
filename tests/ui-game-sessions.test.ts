import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionSnapshot } from '../src/shared/contracts/game.js';
import { sameSessionList } from '../src/ui/game-sessions.js';

const first: SessionSnapshot = {
  sessionId: '00000000-0000-4000-8000-000000000001', instanceId: '00000000-0000-4000-8000-000000000002',
  state: 'exited', revision: 4, startedAt: '2026-01-01T00:00:00.000Z',
};
const second = { ...first, sessionId: '00000000-0000-4000-8000-000000000003' };

test('identical session projections across IPC clones preserve the visible list', () => {
  const rows = Object.freeze([first, second]);
  assert.ok(sameSessionList([], []));
  assert.ok(sameSessionList(rows, structuredClone(rows)));
  assert.ok(!sameSessionList(rows, [second, first]));
  assert.ok(!sameSessionList(rows, [first]));
  assert.ok(!sameSessionList([], [first]));
});

test('the session view notices any changed public field, including a zero exit code', () => {
  const changes = {
    sessionId: second.sessionId, instanceId: second.sessionId, state: 'running', revision: 5,
    startedAt: '2026-01-02T00:00:00.000Z', exitCode: 0,
  } satisfies Required<SessionSnapshot>;
  for (const [field, value] of Object.entries(changes)) {
    assert.equal(sameSessionList([first], [{ ...first, [field]: value }]), false, field);
  }
});
