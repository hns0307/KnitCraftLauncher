import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyWorkerEvent, controlTask } from '../src/core/task/machine.js';
import { GameAdapter } from '../src/ipc/game-adapter.js';
import { blocksInstanceWrite } from '../src/services/launch/occupancy.js';
import { ProfileService } from '../src/services/launch/profiles.js';
import { LaunchService } from '../src/services/launch/service.js';
import { updateSettings } from '../src/services/launch/settings.js';
import type { SavedSession } from '../src/services/storage/game-sessions.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { isInstanceError } from '../src/shared/contracts/instances.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const rootId = randomUUID(), instanceId = randomUUID();
const installer = {
  prepareLaunch: async () => { throw Object.assign(new Error('fixture'), { code: 'ENOENT' }); },
  inspectLaunchMods: async () => { throw new Error('unexpected inspection'); },
  verifyPreparedLaunch: async () => { throw new Error('unexpected verification'); },
};
async function fixture() {
  const base = await mkdtemp(path.join(tmpdir(), 'oucl-launch-history-'));
  const directory = path.join(base, 'meta'); await mkdir(directory);
  const storage = await StorageClient.open(entry, directory);
  await storage.createInstallation({ rootId, dataDirectory: 'D:\\OUCL-fixture' });
  const record = await storage.writeInstance(instanceId, 0, modReadyInstance(rootId, instanceId));
  const profiles = new ProfileService(storage);
  const account = await profiles.createOffline(randomUUID(), { displayName: 'Fixture', gameName: 'Player_1' });
  return { storage, directory, profiles, payload: { instanceId, accountId: account.accountId, expectedRevision: record.revision },
    async close() { await profiles.close(); await storage.close(); await rm(base, { recursive: true, force: true }); } };
}
async function finished(service: LaunchService, id: string) {
  const deadline = Date.now() + 8000;
  do {
    const view = await service.task(rootId, id);
    if (view && ['failed', 'cancelled'].includes(view.task.execution.state)) return view;
    await new Promise(resolve => setTimeout(resolve, 10));
  } while (Date.now() < deadline);
  throw new Error('launch did not settle');
}
function history(state: 'exited' | 'unknown', index: number): SavedSession {
  const id = randomUUID();
  return { rootId, taskId: id, spawned: true, stopTaskIds: [], snapshot: { sessionId: id, instanceId,
    state, revision: 2, startedAt: new Date(Date.UTC(2026, 1, 1) + index).toISOString() } };
}

test('pre-spawn failure releases the instance across restart, while an uncertain intent and a live session still block', async () => {
  const f = await fixture(); const service = new LaunchService(f.storage, f.profiles, installer, undefined, () => 8 * 1024 ** 3);
  try {
    await service.initialize();
    const accepted = await service.launch(randomUUID(), f.payload);
    const done = await finished(service, accepted.taskId);
    assert.equal(done.session?.spawned, false); assert.equal(done.session?.errors?.[0]?.code, 'DEPENDENCY_MISSING');
    await service.close(); await f.storage.close();
    const reopened = await StorageClient.open(entry, f.directory);
    try {
      const sessions = (await reopened.readGameSessions())!.data;
      assert.equal(await blocksInstanceWrite(sessions, reopened, rootId, instanceId), false);
      const uncertain = await reopened.accept(rootId, randomUUID(), 'launch', '4'.repeat(64));
      const intent = { ...sessions.items[0]!, taskId: uncertain.taskId, snapshot: { ...sessions.items[0]!.snapshot, sessionId: uncertain.taskId } };
      assert.equal(await blocksInstanceWrite({ items: [intent] }, reopened, rootId, instanceId), true);
      const cancelled = await reopened.update(rootId, uncertain.taskId, uncertain.execution.revision, controlTask(uncertain.execution, 'cancel').execution);
      await reopened.update(rootId, uncertain.taskId, cancelled.execution.revision, applyWorkerEvent(cancelled.execution,
        { kind: 'cleaned', attempt: 0, sequence: 1 }).execution);
      assert.equal(await blocksInstanceWrite({ items: [intent] }, reopened, rootId, instanceId), false);
      assert.equal(await blocksInstanceWrite({ items: [{ ...intent, spawned: true }] }, reopened, rootId, instanceId), true);
    } finally { await reopened.close(); }
  } finally { await service.close(); await f.close(); }
});

test('memory gating uses the configured heap and reports the local limit through the public task contract', async () => {
  const f = await fixture(); let physicalGiB = 2;
  const service = new LaunchService(f.storage, f.profiles, installer, undefined, () => physicalGiB * 1024 ** 3);
  try {
    await service.initialize();
    const adapter = new GameAdapter(service, async () => rootId);
    for (const [requested, maximum] of [[2048, 1536], [8192, 3072], [1024, 0]] as const) {
      if (requested === 8192) { await updateSettings(f.storage, 0, { memoryMiB: requested }, 16384); physicalGiB = 4; }
      if (requested === 1024) { await updateSettings(f.storage, 1, { memoryMiB: requested }, 2048); physicalGiB = 2; }
      const { taskId } = await service.launch(randomUUID(), f.payload); await finished(service, taskId);
      const error = (await adapter.get(rootId, taskId))?.snapshot.error;
      assert.ok(isInstanceError(error)); assert.equal(error.code, maximum ? 'MEMORY_OUT_OF_RANGE' : 'DEPENDENCY_MISSING');
      assert.deepEqual(error.memoryLimit, maximum ? { requestedMiB: requested, maximumMiB: maximum } : undefined);
    }
  } finally { await service.close(); await f.close(); }
});

test('999 active records admit launch 1000; the next admission archives a settled record and preserves uncertain sessions', async () => {
  const f = await fixture(); const service = new LaunchService(f.storage, f.profiles, installer);
  const rows = Array.from({ length: 999 }, (_, i) => history(i === 0 ? 'unknown' : 'exited', i));
  const first = rows[1]!;
  try {
    await f.storage.writeGameSessions(0, { items: rows }); await service.initialize();
    const one = await service.launch(randomUUID(), f.payload); await finished(service, one.taskId);
    assert.equal((await f.storage.readGameSessions())!.data.items.length, 1000);
    assert.equal(await f.storage.readArchivedSession(rootId, first.taskId), undefined);
    const archive = f.storage.archiveSession.bind(f.storage);
    f.storage.archiveSession = async (...args) => {
      await archive(...args); throw Object.assign(new Error('lost archive acknowledgement'), { code: 'TIMEOUT' });
    };
    const request = randomUUID(); const two = await service.launch(request, f.payload); await finished(service, two.taskId);
    f.storage.archiveSession = archive;
    assert.deepEqual(await service.launch(request, f.payload), two);
    const active = (await f.storage.readGameSessions())!.data.items;
    assert.equal(active.length, 1000); assert.ok(active.some(item => item.taskId === rows[0]!.taskId));
    assert.ok(!active.some(item => item.taskId === first.taskId)); assert.deepEqual(await service.session(rootId, first.taskId), first.snapshot);
    await service.close(); await f.storage.close();
    const reopened = await StorageClient.open(entry, f.directory);
    const restart = new LaunchService(reopened, new ProfileService(reopened), installer);
    try {
      await restart.initialize(); assert.deepEqual(await restart.session(rootId, first.taskId), first.snapshot);
      assert.deepEqual(await restart.launch(request, f.payload), two);
      const third = await restart.launch(randomUUID(), f.payload); await finished(restart, third.taskId);
    } finally { await restart.close(); await reopened.close(); }
  } finally { await service.close(); await f.close(); }
});

test('unavailable capacity accepts no task and a failed journal write returns a queryable cancellation', async () => {
  const f = await fixture(); const service = new LaunchService(f.storage, f.profiles, installer);
  const digest = createHash('sha256').update(JSON.stringify(f.payload)).digest('hex');
  try {
    await service.initialize();
    const write = f.storage.writeGameSessions.bind(f.storage);
    f.storage.writeGameSessions = async () => { throw new Error('disk unavailable'); };
    const request = randomUUID(); const accepted = await service.launch(request, f.payload);
    const view = await new GameAdapter(service, async () => rootId).get(rootId, accepted.taskId);
    assert.equal(view?.snapshot.state, 'cancelled'); assert.deepEqual(await service.launch(request, f.payload), accepted);
    f.storage.writeGameSessions = write; await service.close();
    const legacy = await f.storage.accept(rootId, randomUUID(), 'launch', digest);
    await write(0, { items: Array.from({ length: 1000 }, (_, i) => history('unknown', i)) }); await f.storage.close();
    const reopened = await StorageClient.open(entry, f.directory);
    const restart = new LaunchService(reopened, new ProfileService(reopened), installer);
    try {
      await restart.initialize(); assert.equal((await restart.task(rootId, legacy.taskId))?.task.execution.state, 'cancelled');
      const rejected = randomUUID();
      await assert.rejects(restart.launch(rejected, f.payload), { code: 'NEEDS_RECOVERY' });
      assert.equal(await reopened.findAccepted(rootId, rejected, 'launch', digest), undefined);
    } finally { await restart.close(); await reopened.close(); }
  } finally { await service.close(); await f.close(); }
});
