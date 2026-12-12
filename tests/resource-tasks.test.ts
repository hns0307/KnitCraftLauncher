import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { InstallerAdapter } from '../src/ipc/installer-adapter.js';
import { handleInstances } from '../src/ipc/instances.js';
import { handleResources } from '../src/ipc/resources.js';
import { DownloadError } from '../src/services/download/types.js';
import { sourceKey } from '../src/services/objects/provenance.js';
import { ModrinthClient } from '../src/services/resources/modrinth.js';
import { ResourceService } from '../src/services/resources/service.js';
import type { RecordEnvelope } from '../src/services/storage/records.js';
import { parseResourceLibrary } from '../src/services/storage/resources.js';
import type { ResourceLibrary, ResourceRecord } from '../src/services/storage/resources.js';
import { TaskTable } from '../src/services/storage/tasks.js';
import { isResourceResult, RESOURCE_LIBRARY_LIMIT } from '../src/shared/contracts/resources.js';

const root = randomUUID();
const bytes = Buffer.from('trusted offline resource');
const fileId = createHash('sha1').update(bytes).digest('hex');
const input = { projectId: 'resource', versionId: 'resource', fileId };
const other = { projectId: 'another1', versionId: 'another1', fileId };
const digest = createHash('sha256').update(bytes).digest('hex');
const api = new ModrinthClient(async request => {
  const url = new URL(String(request));
  const id = url.pathname.split('/').at(-1)!;
  return Response.json(url.pathname.includes('/project/') ? { id, project_type: 'mod', title: id }
    : { id, project_id: id, name: '1', game_versions: ['1.20.1'], loaders: ['fabric'], files: [{
      filename: 'local.jar', size: bytes.length, primary: true, hashes: { sha1: fileId },
      url: 'https://cdn.modrinth.com/data/' + id + '/versions/' + id + '/local.jar',
    }] });
});
type Storage = ConstructorParameters<typeof ResourceService>[0];

/** Real SQLite transitions and the production resource parser, with controllable acknowledgement points. */
async function fixture(run: (storage: Storage, tasks: TaskTable, directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), 'knit-resource-tasks-'));
  try {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE tasks (id TEXT PRIMARY KEY, owner_id TEXT, kind TEXT, execution TEXT);' +
        'CREATE TABLE requests (owner_id TEXT, request_id TEXT, kind TEXT, payload_digest TEXT, task_id TEXT UNIQUE REFERENCES tasks(id), PRIMARY KEY(owner_id,request_id))');
      const tasks = new TaskTable(db);
      let index: RecordEnvelope<ResourceLibrary> | undefined;
      const storage: Storage = {
        readInstallation: async () => ({ schemaVersion: 1, revision: 1, data: { rootId: root, dataDirectory: directory } }),
        readResources: async () => structuredClone(index),
        writeResources: async (expected, data) => {
          assert.equal(expected, index?.revision ?? 0);
          index = { schemaVersion: 1, revision: expected + 1, data: parseResourceLibrary(data) };
          return structuredClone(index);
        },
        accept: async (...args) => tasks.accept(...args), findAccepted: async (...args) => tasks.findAccepted(...args),
        get: async (...args) => tasks.get(...args), update: async (...args) => tasks.update(...args),
        listTasks: async (...args) => tasks.list(...args),
      };
      await run(storage, tasks, directory);
    } finally { db.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
}

function gate() {
  let open!: () => void;
  const reached = new Promise<void>(resolve => { open = resolve; });
  return { open, reached };
}
async function drain(service: ResourceService) {
  const deadline = Date.now() + 10000;
  while (service.hasLiveTasks()) {
    assert.ok(Date.now() < deadline, 'resource job did not settle');
    await setImmediate();
  }
}

for (const point of ['before', 'writing', 'persisted', 'acknowledged'] as const) {
  test('resource cancellation via IPC at commit boundary: ' + point, async () => fixture(async storage => {
    const entered = gate(), resume = gate(), aborted = gate();
    let published = 0;
    const hold = async () => { entered.open(); await resume.reached; };
    const update = storage.update;
    storage.update = async (owner, id, rev, execution) => {
      if (point === 'writing' && execution.state === 'committing') await hold();
      const result = await update(owner, id, rev, execution);
      if (point === 'before' && execution.state === 'verifying' || point === 'persisted' && execution.state === 'committing') await hold();
      return result;
    };
    const service = new ResourceService(storage, {
      transferResource: async (spec, _id, options) => {
        options.signal!.addEventListener('abort', aborted.open);
        return { digest, size: bytes.length, sourceKey: sourceKey(spec.expected, spec.anchor) };
      },
      materializeResource: async () => { if (point === 'acknowledged') await hold(); published++; },
    }, api);
    const unexpected = async (): Promise<never> => { throw new Error('UNEXPECTED_INSTALL_ACCESS'); };
    const installer = { list: unexpected, listTasks: unexpected, task: unexpected, create: unexpected, cancel: unexpected };
    const adapter = new InstallerAdapter(installer, storage, service);
    const dispatch = adapter.dispatcher(1, () => {});
    try {
      const { taskId } = await service.download(randomUUID(), input);
      await entered.reached;
      const cancel = () => handleInstances('tasks:control', { contractVersion: 1, requestId: randomUUID(),
        payload: { taskId, action: 'cancel' } }, true, randomUUID(), dispatch);
      const reply = cancel();
      if (point === 'before') {
        await aborted.reached;
        resume.open();
        const result = await reply;
        assert.ok(result.ok);
        assert.deepEqual(result.data, { taskId, accepted: true, state: 'cancelled' });
      } else {
        const result = await reply;
        assert.ok(!result.ok);
        assert.equal(result.error.code, 'CANCEL_TOO_LATE');
        resume.open();
      }
      await drain(service);
      const committed = point !== 'before';
      assert.equal(published, committed ? 1 : 0);
      assert.equal((await service.library()).items[0]!.downloaded, committed);
      assert.equal((await service.get(root, taskId))!.snapshot.state, committed ? 'completed' : 'cancelled');
      if (committed) await assert.rejects(service.cancel(root, taskId), { code: 'CANCEL_TOO_LATE' });
    } finally { resume.open(); adapter.close(); await service.close(); }
  }));
}

test('512 failed attempts retain history and exact request identities without exhausting the library', async t => {
  t.mock.method(console, 'warn', () => {});
  await fixture(async (storage, tasks) => {
    let fail = true, published = 0, transfers = 0;
    const effects = {
      transferResource: async () => {
        transfers++;
        if (fail) throw new DownloadError('NETWORK_FAILED');
        return { digest, size: bytes.length, sourceKey: 'b'.repeat(64) };
      },
      materializeResource: async () => { published++; },
    };
    const service = new ResourceService(storage, effects, api);
    const original = randomUUID();
    const first = await service.download(original, input);
    try {
      await drain(service);
      for (let attempt = 1; attempt < 512; attempt++) {
        await service.download(randomUUID(), input);
        await drain(service);
      }
      const entries = (await service.library()).items;
      assert.ok(entries.length > 0 && entries.length < 512);
      assert.ok(entries.every(item => !item.downloaded && item.errorCode === 'NETWORK_FAILED'));
      assert.ok(!entries.some(item => item.taskId === first.taskId));
    } finally { await service.close(); }
    tasks.recover();
    const next = new ResourceService(storage, effects, api);
    try {
      await next.initialize();
      fail = false;
      assert.deepEqual(await next.download(original, input), first);
      await assert.rejects(next.download(original, other), { code: 'REVISION_CONFLICT' });
      assert.equal((await next.get(root, first.taskId))!.snapshot.state, 'failed');
      const history = await next.list(root);
      assert.equal(new Set(history.map(task => task.taskId)).size, 512);
      assert.ok(history.every(task => task.state === 'failed'));
      const retry = await next.download(randomUUID(), input);
      const another = await next.download(randomUUID(), other);
      await drain(next);
      assert.equal((await next.get(root, retry.taskId))!.snapshot.state, 'completed');
      assert.equal((await next.get(root, another.taskId))!.snapshot.state, 'completed');
      assert.deepEqual(await next.download(original, input), first);
      assert.equal(transfers, 514);
      assert.equal(published, 2);
    } finally { await next.close(); }
  });
});

test('a full library preserves real publications, pending work and recovery evidence and diagnoses capacity over IPC', async () =>
  fixture(async (storage, tasks, directory) => {
    const selected = await api.select(input);
    const items: ResourceRecord[] = [];
    for (let i = 0; i < RESOURCE_LIBRARY_LIMIT; i++) {
      const task = tasks.accept(root, randomUUID(), 'download', 'a'.repeat(64));
      const state = i === 0 ? 'needsRecovery' : i === 1 ? 'running' : i === 2 ? 'failed' : i === 3 ? 'cancelled' : 'completed';
      tasks.update(root, task.taskId, 1, { ...task.execution, state, revision: 2, attempt: 1 });
      items.push({ ...input, taskId: task.taskId, kind: 'mod', title: 'Local', versionName: '1', filename: selected.filename,
        size: bytes.length, downloaded: state === 'completed', spec: selected.spec,
        ...(state === 'completed' ? { object: { digest, size: bytes.length, sourceKey: sourceKey(selected.spec.expected, selected.spec.anchor) } } : {}) });
    }
    await storage.writeResources(0, { rootId: root, items });
    const conflict = path.join(directory, 'resource-library', 'mod', items[2]!.taskId, selected.filename);
    await mkdir(path.dirname(conflict), { recursive: true });
    await writeFile(conflict, bytes);
    const effects = {
      transferResource: async () => ({ digest, size: bytes.length, sourceKey: 'b'.repeat(64) }),
      materializeResource: async () => {},
    };
    const service = new ResourceService(storage, effects, api);
    try {
      const accepted = await service.download(randomUUID(), other);
      await drain(service);
      const current = (await service.library()).items;
      assert.equal(current.length, RESOURCE_LIBRARY_LIMIT);
      assert.ok(!current.some(item => item.taskId === items[3]!.taskId));
      assert.equal((await service.get(root, items[3]!.taskId))!.snapshot.state, 'cancelled');
      assert.ok(current.some(item => item.taskId === accepted.taskId && item.downloaded));
      assert.deepEqual(await readFile(conflict), bytes);
      const requestId = randomUUID();
      const third = { ...input, projectId: 'third123', versionId: 'third123' };
      const result = await handleResources('resources:download', { contractVersion: 1, requestId, payload: third }, true,
        randomUUID(), async () => { await service.download(requestId, third); throw new Error('unexpected acceptance'); });
      assert.ok(!result.ok);
      assert.equal(result.error.messageKey, 'resourceLibraryFull');
      assert.ok(!result.error.retryable && isResourceResult(result, requestId, 'resources:download'));
      assert.ok(!isResourceResult(result, requestId, 'resources:library'));
      assert.deepEqual((await service.library()).items, current);
      assert.equal(tasks.list(root, 'download').length, RESOURCE_LIBRARY_LIMIT + 1);
    } finally { await service.close(); }
  }));

test('legacy exhausted indexes compact once and paginate the full history without dropping cancelled tasks', async () =>
  fixture(async (storage, tasks) => {
    const selected = await api.select(input);
    const items: ResourceRecord[] = [];
    const original = randomUUID();
    const payloadDigest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    for (let i = 0; i < 1001; i++) {
      const task = tasks.accept(root, i === 0 ? original : randomUUID(), 'download', payloadDigest);
      tasks.update(root, task.taskId, 1, { ...task.execution, state: i % 2 ? 'failed' : 'cancelled', revision: 2, attempt: 1 });
      if (i < RESOURCE_LIBRARY_LIMIT) items.push({ ...input, taskId: task.taskId, kind: 'mod', title: 'Local', versionName: '1',
        filename: selected.filename, size: bytes.length, downloaded: false, spec: selected.spec });
    }
    await storage.writeResources(0, { rootId: root, items });
    tasks.recover();
    const service = new ResourceService(storage, {
      transferResource: async () => ({ digest, size: bytes.length, sourceKey: sourceKey(selected.spec.expected, selected.spec.anchor) }),
      materializeResource: async () => {},
    }, api);
    try {
      await service.initialize();
      const retry = await service.download(randomUUID(), input);
      await drain(service);
      const index = (await storage.readResources())!;
      assert.equal(index.revision, 3, 'one admission and one publication');
      assert.ok(index.data.items.length <= 8 && index.data.items.some(item => item.taskId === retry.taskId && item.downloaded));
      assert.deepEqual(await service.download(original, input), { taskId: items[0]!.taskId });
      assert.equal((await service.get(root, items[0]!.taskId))!.snapshot.state, 'cancelled');
      const history = await service.list(root);
      assert.equal(history.length, 1002);
      assert.equal(new Set(history.map(task => task.taskId)).size, 1002);
      assert.equal(history.filter(task => task.state === 'cancelled').length, 501);
    } finally { await service.close(); }
  }));
