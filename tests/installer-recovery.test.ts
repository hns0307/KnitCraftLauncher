import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { controlTask } from '../src/core/task/machine.js';
import { InstallerAdapter } from '../src/ipc/installer-adapter.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { installIdentity, InstallerService } from '../src/services/install/installer.js';
import { LoaderService } from '../src/services/loaders/service.js';
import type { InstanceRecord, InstanceSummary } from '../src/services/storage/instance-records.js';
import { WorkerError } from '../src/services/workers/protocol.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { InstanceContractError } from '../src/shared/contracts/instances.js';
import { canRequestTaskCancellation } from '../src/ui/task-controls.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const rootId = randomUUID();
const input = { rootId, mcVersionId: '1.20.1', displayName: 'Test reservation', isolation: 'on' as const };
const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
const loader = { kind: 'fabric' as const, version: '0.16.14' };
const loaderInput = { rootId, minecraftVersion: input.mcVersionId, displayName: input.displayName,
  isolation: input.isolation, loader: loader.kind, loaderVersion: loader.version };
const loaderDigest = createHash('sha256').update(JSON.stringify({ ...input, loader })).digest('hex');

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'kcl-install-recovery-'));
  const directory = path.join(base, 'metadata');
  const dataDirectory = path.join(base, 'games');
  let storage: StorageClient | undefined;
  let service: InstallerService | undefined;
  async function close() {
    try { await service?.close(); } finally { await storage?.close(); }
  }
  t.after(async () => {
    try { await close(); } finally { await rm(base, { recursive: true, force: true }); }
  });
  await mkdir(directory); await mkdir(dataDirectory);
  let starts = 0;
  const metadata = new InstallMetadataService({
    installRequirements: async () => ({ javaMajor: 17, source: 'official' }),
    resolve: async () => { starts++; throw new Error('Stop the new attempt before any downloads'); },
  }, { read: async () => { throw new Error('Unexpected network request'); } });
  async function open() {
    await close();
    storage = await StorageClient.open(entry, directory);
    // These tests exercise real SQLite/JSON storage, without planning a Windows game layout.
    storage.readInstallation = async () => ({ schemaVersion: 1, revision: 1, data: { rootId, dataDirectory } });
    service = new InstallerService(storage, entry, metadata);
    return { storage, service };
  }
  function journal() {
    const db = new DatabaseSync(path.join(directory, 'tasks.sqlite'), { readOnly: true });
    try {
      return db.prepare(`SELECT COUNT(*) AS records, SUM(length(CAST(COALESCE(before_json,'') AS BLOB))
        + length(CAST(after_json AS BLOB))) AS bytes FROM operations WHERE record_id='instances'`).get();
    } finally { db.close(); }
  }
  return { open, starts: () => starts, journal };
}

async function reserve(storage: StorageClient, requestId: string, instanceOverride?: string): Promise<InstanceRecord> {
  const task = await storage.accept(rootId, requestId, 'install', digest);
  const instanceId = instanceOverride ?? installIdentity(task.taskId, 'instance');
  const record: InstanceRecord = { formatVersion: 2, loader: { kind: 'vanilla' }, phase: 'reserved',
    summary: { ...input, taskId: task.taskId, instanceId, state: 'installing', revision: 1 } };
  return (await storage.writeInstance(instanceId, 0, record)).data;
}

async function assertInactive(storage: StorageClient, service: InstallerService, taskId: string, state: 'needsRecovery' | 'cancelled' | 'failed') {
  const saved = (await storage.readInstances())!.data.items.find(item => item.taskId === taskId);
  assert.ok(saved); assert.equal(saved.state, state);
  const record = (await storage.readInstance(saved.instanceId))!.data;
  assert.equal(record.phase, state); assert.deepEqual(saved, record.summary);
  const adapter = new InstallerAdapter(service, storage);
  try {
    const dispatch = adapter.dispatcher(1, () => {});
    const { snapshot } = await dispatch('tasks:get', { taskId }, randomUUID());
    assert.equal(snapshot.state, state); assert.equal(snapshot.stage, state);
    assert.equal(canRequestTaskCancellation(snapshot, 'confirmed'), false);
    if (state === 'needsRecovery') assert.equal(snapshot.error?.code, 'NEEDS_RECOVERY');
    await assert.rejects(dispatch('tasks:control', { taskId, action: 'cancel' }, randomUUID()), { code: 'INVALID_TASK_STATE' });
  } finally { adapter.close(); }
}

test('cancellation during failure publication or pack disposal cannot replace the failed outcome', async t => {
  const f = await fixture(t);
  const { storage, service } = await f.open();
  const adapter = new InstallerAdapter(service, storage);
  const dispatch = adapter.dispatcher(1, () => {});
  const attempts: string[][] = [];
  async function cancel(taskId: string) {
    const { snapshot } = await dispatch('tasks:get', { taskId }, randomUUID());
    const outcome = await dispatch('tasks:control', { taskId, action: 'cancel' }, randomUUID())
      .then(reply => reply.state, (error: unknown) => error instanceof InstanceContractError ? error.code : 'unexpected');
    attempts.push([snapshot.state, outcome]);
  }
  // The metadata fixture fails before downloading. Hold each cleanup step until
  // the real control request has returned, including while the failed task is still live.
  const write = storage.writeInstance.bind(storage);
  storage.writeInstance = async (...args) => {
    const saved = await write(...args);
    if (saved.data.phase === 'failed') await cancel(saved.data.summary.taskId);
    return saved;
  };
  try {
    const { taskId } = await service.createFromPack(randomUUID(), input, {
      sha256: 'a'.repeat(64), publish: async () => assert.fail('Unexpected pack publication'), dispose: () => cancel(taskId),
    });
    const deadline = Date.now() + 15000;
    while (service.hasLiveInstalls() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(service.hasLiveInstalls(), false);
    assert.deepEqual(attempts, [['failing', 'INVALID_TASK_STATE'], ['failed', 'INVALID_TASK_STATE']]);
    await assertInactive(storage, service, taskId, 'failed');
    const next = await f.open();
    await next.service.initialize();
    await assertInactive(next.storage, next.service, taskId, 'failed');
  } finally { adapter.close(); }
});

test('a lost installation index acknowledgement leaves one cancelled receipt and releases the name', async t => {
  const f = await fixture(t);
  const { service, storage } = await f.open();
  const write = storage.writeInstances.bind(storage);
  storage.writeInstances = async (...args) => {
    await write(...args); storage.writeInstances = write; throw new WorkerError('TIMEOUT');
  };
  const requestId = randomUUID();
  await assert.rejects(service.create(requestId, input), { code: 'TIMEOUT' });
  const accepted = await storage.findAccepted(rootId, requestId, 'install', digest);
  assert.ok(accepted);
  const { taskId } = accepted;
  assert.equal(accepted.execution.attempt, 0);
  const retries = await Promise.all([service.create(requestId, input), service.create(requestId, input)]);
  assert.deepEqual(retries, [{ taskId }, { taskId }]);
  await assertInactive(storage, service, taskId, 'cancelled');
  assert.equal(service.hasLiveInstalls(), false);
  const before = f.journal();
  for (let n = 0; n < 2; n++) {
    const next = await f.open();
    await next.service.initialize();
    assert.deepEqual(await next.service.create(requestId, input), { taskId });
    await assertInactive(next.storage, next.service, taskId, 'cancelled');
    assert.deepEqual(f.journal(), before);
    assert.equal(f.starts(), 0); assert.equal(next.service.hasLiveInstalls(), false);
    if (n === 1) {
      const newRequest = randomUUID();
      const [one, two] = await Promise.all([next.service.create(newRequest, input), next.service.create(newRequest, input)]);
      assert.deepEqual(one, two); assert.notEqual(one.taskId, taskId);
      const deadline = Date.now() + 15000;
      while (next.service.hasLiveInstalls() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(f.starts(), 1); assert.equal(next.service.hasLiveInstalls(), false);
      assert.equal((await next.storage.get(rootId, one.taskId))?.execution.attempt, 1);
      assert.equal((await next.service.list(rootId)).length, 2);
    }
  }
});

test('a repeated request reconciles an abandoned reservation without starting another executor', async t => {
  const f = await fixture(t);
  const { service, storage } = await f.open();
  const request = randomUUID();
  const { summary } = await reserve(storage, request);
  await storage.writeInstances(0, { items: [summary] });
  assert.deepEqual(await service.create(request, input), { taskId: summary.taskId });
  await assertInactive(storage, service, summary.taskId, 'cancelled');
  assert.equal(f.starts(), 0);
});

test('a lost private loader reservation acknowledgement settles before a retry and never starts a second executor', async t => {
  const f = await fixture(t);
  const { service, storage } = await f.open();
  let catalogs = 0;
  const dispatch = new LoaderService({ catalog: async (kind, minecraftVersion) => {
    catalogs++;
    return { evidence: { sourceUrl: 'https://official.invalid', sha256: 'a'.repeat(64) },
      items: [{ kind, minecraftVersion, loaderVersion: loader.version, stable: true }] };
  } }, service).dispatcher();
  const write = storage.writeInstance.bind(storage);
  storage.writeInstance = async (...args) => {
    await write(...args);
    storage.writeInstance = write;
    throw new WorkerError('TIMEOUT');
  };
  const requestId = randomUUID();
  const create = (id: string) => dispatch('loaders:create', loaderInput, id);
  await assert.rejects(create(requestId), { code: 'UNAVAILABLE' });
  const accepted = await storage.findAccepted(rootId, requestId, 'install', loaderDigest);
  assert.ok(accepted);
  assert.equal(accepted.execution.attempt, 0);
  await assertInactive(storage, service, accepted.taskId, 'cancelled');
  const replies = await Promise.all([create(requestId), create(requestId)]);
  assert.deepEqual(replies, [{ taskId: accepted.taskId }, { taskId: accepted.taskId }]);
  assert.equal(catalogs, 1);
  assert.equal(service.hasLiveInstalls(), false);

  // The next request can use the name. Interrupt the first task update to replay
  // the receipt while its real executor still owns this installation.
  const fresh = randomUUID();
  const update = storage.update.bind(storage);
  const running: string[] = [];
  storage.update = async (...args) => {
    const saved = await update(...args);
    if (saved.execution.state === 'running') running.push((await create(fresh)).taskId);
    return saved;
  };
  const next = await create(fresh);
  assert.notEqual(next.taskId, accepted.taskId);
  const deadline = Date.now() + 15000;
  while (service.hasLiveInstalls() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(service.hasLiveInstalls(), false);
  assert.deepEqual(running, [next.taskId]);
  assert.equal(catalogs, 2);
  assert.equal((await storage.get(rootId, next.taskId))?.execution.attempt, 1);
  assert.equal((await service.list(rootId)).length, 2);
});

test('offline loader receipts recover an unindexed reservation and reject mismatched records', async t => {
  const f = await fixture(t);
  const { storage } = await f.open();
  async function seed(version: string) {
    const requestId = randomUUID();
    const task = await storage.accept(rootId, requestId, 'install', loaderDigest);
    const instanceId = installIdentity(task.taskId, 'instance');
    await storage.writeInstance(instanceId, 0, { formatVersion: 2, loader: { ...loader, version }, phase: 'reserved',
      summary: { ...input, taskId: task.taskId, instanceId, state: 'installing', revision: 1 } });
    return { requestId, taskId: task.taskId };
  }
  const valid = await seed(loader.version);
  const mismatch = await seed('0.16.13');
  for (let n = 0; n < 2; n++) {
    const reopened = await f.open();
    await reopened.service.initialize();
    const dispatch = new LoaderService({ catalog: async () => assert.fail('Unexpected catalog request') }, reopened.service).dispatcher();
    await assert.rejects(dispatch('loaders:create', loaderInput, mismatch.requestId), { code: 'NEEDS_RECOVERY' });
    assert.equal((await reopened.storage.get(rootId, mismatch.taskId))?.execution.attempt, 0);
    assert.deepEqual(await dispatch('loaders:create', loaderInput, valid.requestId), { taskId: valid.taskId });
    await assertInactive(reopened.storage, reopened.service, valid.taskId, 'cancelled');
    assert.equal((await reopened.service.list(rootId)).length, 1);
    assert.equal(f.journal()?.records, 1);
    assert.equal(reopened.service.hasLiveInstalls(), false);
  }
});

test('startup reconciles pristine, legacy and partially settled reservations but never replays uncertain attempts', async t => {
  const f = await fixture(t);
  const { storage } = await f.open();
  const pristine = await reserve(storage, randomUUID());
  const legacy = await reserve(storage, randomUUID());
  const old = await storage.writeInstance(legacy.summary.instanceId, 1, { ...legacy, phase: 'needsRecovery',
    summary: { ...legacy.summary, revision: 2, state: 'needsRecovery' } });
  const partial = await reserve(storage, randomUUID());
  const attempted = await reserve(storage, randomUUID());
  const wrongIdentity = await reserve(storage, randomUUID(), randomUUID());
  const progress = await reserve(storage, randomUUID());
  const prepared = await reserve(storage, randomUUID());
  const evidence = modReadyInstance(rootId, prepared.summary.instanceId);
  const incomplete = await storage.writeInstance(prepared.summary.instanceId, 1, { ...evidence, phase: 'needsRecovery',
    summary: { ...prepared.summary, revision: 2, state: 'needsRecovery' } });
  const task = (await storage.get(rootId, partial.summary.taskId))!;
  await storage.update(rootId, task.taskId, 1, { ...task.execution, state: 'cancelled', revision: 2 });
  await storage.update(rootId, attempted.summary.taskId, 1, controlTask(task.execution, 'start').execution);
  await storage.update(rootId, progress.summary.taskId, 1, { ...task.execution, revision: 2, attempt: 1, bytesDone: 1 });
  const items = [pristine, old.data, partial, attempted, wrongIdentity, progress, incomplete.data].map(row => row.summary);
  await storage.writeInstances(0, { items });
  for (let n = 0; n < 2; n++) {
    const next = await f.open();
    await next.service.initialize();
    for (const row of [pristine, legacy, partial]) await assertInactive(next.storage, next.service, row.summary.taskId, 'cancelled');
    for (const row of [attempted, wrongIdentity, progress, prepared]) await assertInactive(next.storage, next.service, row.summary.taskId, 'needsRecovery');
    assert.deepEqual(await next.storage.readInstance(prepared.summary.instanceId), incomplete);
    const index = (await next.storage.readInstances())!;
    assert.deepEqual(index.data.items.map(item => item.instanceId), items.map(item => item.instanceId));
    assert.equal(index.revision, 2); assert.equal(f.journal()?.records, 2);
    assert.equal(f.starts(), 0);
  }
});

test('unchanged index survives repeated starts without journal growth, changed summaries use one ordered CAS', async t => {
  const f = await fixture(t);
  const { storage } = await f.open();
  const items: InstanceSummary[] = [];
  for (let i = 0; i < 100; i++) {
    const task = await storage.accept(rootId, randomUUID(), 'install', digest);
    await storage.update(rootId, task.taskId, 1, { ...task.execution, state: 'completed', revision: 2, attempt: 1 });
    const instanceId = installIdentity(task.taskId, 'instance');
    const record = modReadyInstance(rootId, instanceId);
    record.summary = { ...record.summary, taskId: task.taskId, displayName: `Ready ${i}` };
    items.push((await storage.writeInstance(instanceId, 0, record)).data.summary);
  }
  const original = await storage.writeInstances(0, { items });
  const before = f.journal();
  for (let n = 0; n < 2; n++) {
    const next = await f.open();
    await next.service.initialize();
    assert.deepEqual(await next.storage.readInstances(), original);
    assert.deepEqual(f.journal(), before);
  }
  const next = await f.open();
  for (const index of [3, 42, 98]) {
    const item = items[index]!;
    const record = (await next.storage.readInstance(item.instanceId))!;
    const updated = { ...item, revision: 2, displayName: `Changed ${index}` };
    await next.storage.writeInstance(item.instanceId, 1, { ...record.data, summary: updated });
    items[index] = updated;
  }
  await next.service.initialize(); await next.service.initialize();
  const saved = (await next.storage.readInstances())!;
  assert.equal(saved.revision, 2); assert.deepEqual(saved.data.items, items);
  assert.equal(f.journal()?.records, 2);
});

test('inconsistent ownership aborts index publication and concurrent changes remain protected by CAS', async t => {
  const f = await fixture(t);
  const { storage, service } = await f.open();
  const { summary } = await reserve(storage, randomUUID());
  const other = await reserve(storage, randomUUID());
  const original = await storage.writeInstances(0, { items: [summary, { ...other.summary, rootId: randomUUID() }] });
  await assert.rejects(service.initialize(), { code: 'NEEDS_RECOVERY' });
  assert.deepEqual(await storage.readInstances(), original);
  const write = storage.writeInstances.bind(storage);
  await write(1, { items: [summary, other.summary] });
  storage.writeInstances = async (revision, data) => {
    await write(revision, { items: [other.summary, summary] });
    return write(revision, data);
  };
  await assert.rejects(service.initialize(), { code: 'REVISION_CONFLICT' });
  assert.deepEqual((await storage.readInstances())!.data.items, [other.summary, summary]);
  storage.writeInstances = write;
  await service.initialize();
  assert.deepEqual((await service.list(rootId)).map(item => item.instanceId), [other.summary.instanceId, summary.instanceId]);
});
