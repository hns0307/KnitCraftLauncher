import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createExecution } from '../src/core/task/machine.js';
import { parseReply, parseStorageRequest } from '../src/services/workers/protocol.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { TASK_PAGE_SIZE } from '../src/services/storage/tasks.js';

test('task pages reject broad requests, malformed cursors and mixed or out-of-order worker replies', () => {
  const ownerId = randomUUID(), id = randomUUID();
  const command = { kind: 'tasks:read-page', ownerId, taskKind: 'download' };
  const query = { version: 1, id, command };
  assert.deepEqual(parseStorageRequest(query), query);
  for (const extra of [{ limit: 2000 }, { taskKind: 'launch' }, { ownerId: null }, { afterTaskId: 'arbitrary' }]) {
    assert.throws(() => parseStorageRequest({ ...query, command: { ...command, ...extra } }), { code: 'INVALID_MESSAGE' });
  }

  const task = { taskId: '00000000-0000-4000-8000-000000000001', ownerId, kind: 'install', execution: createExecution() };
  const next = { ...task, taskId: '00000000-0000-4000-8000-000000000002' };
  const reply = { version: 1, kind: 'response', id, ok: true, tasks: [task, next] };
  assert.deepEqual(parseReply(reply), reply);
  assert.throws(() => parseReply({ ...reply, task }), { code: 'INVALID_MESSAGE' });
  for (const tasks of [[task, task], [next, task], [{ ...task, kind: 'launch' }], [task, { ...next, kind: 'download' }],
    [task, { ...next, ownerId: randomUUID() }], Array(TASK_PAGE_SIZE + 1).fill(task)]) {
    assert.throws(() => parseReply({ ...reply, tasks }), { code: 'INVALID_MESSAGE' });
  }
});

test('storage worker reads a stable owner and domain with an exclusive task cursor', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'knitcraft-task-page-'));
  let storage: StorageClient | undefined;
  try {
    storage = await StorageClient.open(new URL('../src/services/workers/entry.js', import.meta.url), root);
    const owner = randomUUID(), other = randomUUID(), digest = 'a'.repeat(64);
    await assert.rejects(storage.listTasks(owner, 'install'), { code: 'NEEDS_RECOVERY' });
    // This lexical Windows path is never accessed. Only the worker's temporary metadata store is opened.
    await storage.createInstallation({ rootId: owner, dataDirectory: 'D:\\KnitCraft' });
    const first = await storage.accept(owner, randomUUID(), 'download', digest);
    const second = await storage.accept(owner, randomUUID(), 'download', digest);
    const install = await storage.accept(owner, randomUUID(), 'install', digest);
    await storage.accept(other, randomUUID(), 'download', digest);
    await assert.rejects(storage.listTasks(other, 'download'), { code: 'NEEDS_RECOVERY' });
    assert.deepEqual(await storage.listTasks(owner, 'install'), [install]);
    const ordered = first.taskId < second.taskId ? [first, second] : [second, first];
    assert.deepEqual(await storage.listTasks(owner, 'download'), ordered);
    assert.deepEqual(await storage.listTasks(owner, 'download', ordered[0]!.taskId), ordered.slice(1));
    assert.deepEqual(await storage.listTasks(owner, 'download', ordered[1]!.taskId), []);
  } finally {
    await storage?.close();
    await rm(root, { recursive: true, force: true });
  }
});
