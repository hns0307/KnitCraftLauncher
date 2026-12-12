import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { applyWorkerEvent, controlTask, createExecution } from '../src/core/task/machine.js';
import { InstallerAdapter } from '../src/ipc/installer-adapter.js';
import { handleInstances } from '../src/ipc/instances.js';
import { createInstanceBridge } from '../src/ipc/preload-instances.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { InstallerService } from '../src/services/install/installer.js';
import type { InstanceSummary } from '../src/services/storage/instance-records.js';
import { StorageClient } from '../src/services/workers/storage-client.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
function unexpected(): never { throw new Error('Unexpected metadata or subscription operation'); }

async function seed(directory: string, rootId: string, items: InstanceSummary[]): Promise<void> {
  const setup = await StorageClient.open(entry, directory);
  try {
    await setup.createInstallation({ rootId, dataDirectory: 'D:\\KnitCraft' });
    await setup.writeInstances(0, { items });
  } finally { await setup.close(); }

  // Prepare the offline history in one transaction with the worker closed. Reopening validates both tables.
  const db = new DatabaseSync(path.join(directory, 'tasks.sqlite'));
  try {
    db.exec('BEGIN IMMEDIATE');
    const task = db.prepare('INSERT INTO tasks (id, owner_id, kind, execution) VALUES (?, ?, ?, ?)');
    const request = db.prepare('INSERT INTO requests (owner_id, request_id, kind, payload_digest, task_id) VALUES (?, ?, ?, ?, ?)');
    const cancelling = controlTask(createExecution(), 'cancel').execution;
    const cancelled = applyWorkerEvent(cancelling, { kind: 'cleaned', attempt: 0, sequence: 1 }).execution;
    for (const item of items) {
      task.run(item.taskId, rootId, 'install', JSON.stringify(cancelled));
      request.run(rootId, randomUUID(), 'install', 'a'.repeat(64), item.taskId);
    }
    db.exec('COMMIT');
  } finally { db.close(); }
}

test('1,000 indexed installs reach the preload within 3 seconds and page through a single ordered snapshot', async t => {
  const rootId = randomUUID();
  const items: InstanceSummary[] = Array.from({ length: 1000 }, () => ({
    instanceId: randomUUID(), rootId, taskId: randomUUID(), displayName: 'Retry', mcVersionId: '1.20.1',
    isolation: 'on', state: 'cancelled', revision: 2,
  }));
  const directory = await mkdtemp(path.join(tmpdir(), 'knitcraft-task-history-'));
  let storage: StorageClient | undefined;
  let service: InstallerService | undefined;
  let adapter: InstallerAdapter | undefined;
  try {
    await seed(directory, rootId, items);
    storage = await StorageClient.open(entry, directory);
    const metadata = new InstallMetadataService({ resolve: unexpected, installRequirements: unexpected }, { read: unexpected });
    service = new InstallerService(storage, entry, metadata);
    adapter = new InstallerAdapter(service, storage);
    const dispatch = adapter.dispatcher(1, unexpected);
    const bridge = createInstanceBridge({
      invoke: (channel, input: unknown) => {
        assert.equal(channel, 'tasks:list');
        return handleInstances('tasks:list', input, true, randomUUID(), dispatch);
      },
      on: unexpected, removeListener: unexpected,
    });
    const indexes = t.mock.method(storage, 'readInstances');
    const batches = t.mock.method(storage, 'listTasks');
    const single = t.mock.method(storage, 'get');
    const started = performance.now();
    const first = await bridge.listTasks({ limit: 100 });
    const elapsed = performance.now() - started;
    t.diagnostic(['tasks:list', process.platform, process.arch, process.version, 'history=1000', 'limit=100',
      'elapsedMs=' + elapsed.toFixed(1), 'indexReads=' + indexes.mock.callCount(),
      'taskBatches=' + batches.mock.callCount(), 'singleReads=' + single.mock.callCount()].join(' '));
    assert.ok(first.ok, JSON.stringify(first));
    assert.ok(elapsed < 3000, 'preload deadline exceeded');
    assert.equal(first.data.items.length, 100);
    assert.ok(first.data.items.every(row => row.state === 'cancelled' && row.stage === 'cancelled'));
    const ids = first.data.items.map(item => item.taskId);
    let cursor = first.data.nextCursor;
    assert.ok(cursor);

    // Replace an indexed attempt before continuing. Only a fresh query should observe the change.
    const newer = await storage.accept(rootId, randomUUID(), 'install', 'b'.repeat(64));
    const replacement = { ...items.at(-1)!, instanceId: randomUUID(), taskId: newer.taskId, state: 'installing' as const };
    await storage.writeInstances(1, { items: [replacement, ...items.slice(0, -1)] });
    while (cursor) {
      const page = await bridge.listTasks({ limit: 100, cursor });
      assert.ok(page.ok);
      ids.push(...page.data.items.map(row => row.taskId));
      assert.ok(ids.length <= items.length);
      cursor = page.data.nextCursor;
    }
    assert.deepEqual(ids, items.map(item => item.taskId));
    assert.equal(indexes.mock.callCount(), 1);
    assert.equal(batches.mock.callCount(), 1);
    assert.equal(single.mock.callCount(), 0);

    const queued = await bridge.listTasks({ limit: 100, state: 'queued' });
    assert.ok(queued.ok);
    assert.deepEqual(queued.data.items.map(item => item.taskId), [newer.taskId]);
    assert.equal(queued.data.nextCursor, undefined);
    assert.equal(indexes.mock.callCount(), 2);
    assert.equal(single.mock.callCount(), 0);
  } finally {
    adapter?.close();
    await service?.close();
    await storage?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
