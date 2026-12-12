import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { applyWorkerEvent, controlTask } from '../src/core/task/machine.js';
import { InstallerAdapter } from '../src/ipc/installer-adapter.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { CatalogService } from '../src/services/catalog/service.js';
import { OfficialMetadataReader } from '../src/services/catalog/transport.js';
import { InstallerService } from '../src/services/install/installer.js';
import { InstallerArtifactResolver } from '../src/services/loaders/installer-artifact.js';
import { InstallerPreparationService } from '../src/services/loaders/installer-preparation.js';
import { LoaderInstallMetadataService } from '../src/services/loaders/install-metadata.js';
import { LoaderMavenResolver } from '../src/services/loaders/maven.js';
import { isOfficialLoaderMetadataUrl, LoaderMetadataClient } from '../src/services/loaders/metadata.js';
import { InstallerProcessorExecutor } from '../src/services/loaders/processor-executor.js';
import { LoaderService } from '../src/services/loaders/service.js';
import type { LoaderKind } from '../src/shared/contracts/loaders.js';
import { loaderInstallation } from './fixtures/loader-installation.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';
import { installationFixture } from './helpers/installation.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);

async function fixture(t: TestContext, kind: LoaderKind, major?: number) {
  const rootId = randomUUID();
  const { storage, games, cleanup } = await installationFixture(t, entry, rootId, 'knitcraft-loader-');
  const source = loaderInstallation(kind, major);
  let transfers = 0;
  const request: typeof fetch = async (url, options) => {
    // Hold each metadata loader at its actual JAR transfer until its consumer cancels.
    if (String(url).endsWith(`/${kind}-loader-${source.version}.jar`) && options?.method !== 'HEAD') {
      const signal = options?.signal;
      assert.ok(signal);
      transfers++;
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new DOMException('Cancelled', 'AbortError');
    }
    return source.request(url, options);
  };
  const reader = new OfficialMetadataReader(request);
  const vanilla = new InstallMetadataService(new CatalogService(reader, storage), reader);
  const catalog = new LoaderMetadataClient(new OfficialMetadataReader(request, isOfficialLoaderMetadataUrl));
  const installer = new InstallerService(storage, entry, vanilla,
    new LoaderInstallMetadataService(vanilla, catalog, new LoaderMavenResolver(request)),
    new InstallerPreparationService(vanilla, catalog, new InstallerArtifactResolver(request)),
    async javaMajor => { assert.equal(javaMajor, source.javaMajor); return process.execPath; }, undefined, request);
  cleanup.defer(() => installer.close());
  const adapter = new InstallerAdapter(installer, storage);
  cleanup.defer(() => adapter.close());
  const dispatch = adapter.dispatcher(1, () => assert.fail('No subscriptions'));
  const loader = new LoaderService(catalog, installer).dispatcher();
  const create = (requestId: string) => loader('loaders:create', { rootId, loader: kind, loaderVersion: source.version,
    minecraftVersion: source.id, displayName: 'Cancellation fixture', isolation: 'on' }, requestId);

  async function wait(taskId: string, reached: () => boolean) {
    const deadline = Date.now() + 60000;
    while (!reached()) {
      const task = await installer.task(rootId, taskId);
      if (reached()) break;
      if (!installer.hasLiveInstalls() || Date.now() > deadline) assert.fail(`${kind} stopped at ${task.stage} (${task.task.execution.state})`);
      await delay(20);
    }
  }
  async function cancel(taskId: string) {
    const accepted = await dispatch('tasks:control', { taskId, action: 'cancel' }, randomUUID());
    assert.ok(accepted.accepted);
    await wait(taskId, () => !installer.hasLiveInstalls());
    const cancelled = await installer.task(rootId, taskId);
    assert.equal(cancelled.instance?.state, 'cancelled');
    assert.equal(cancelled.task.execution.state, 'cancelled');
    assert.ok(cancelled.instance);
    await assert.rejects(installer.prepareLaunch(cancelled.instance.instanceId, cancelled.instance.revision, new AbortController().signal),
      { code: 'INSTANCE_NOT_FOUND' });
    return cancelled.instance.instanceId;
  }
  async function protectPlayer() {
    let task = await storage.accept(rootId, randomUUID(), 'install', 'a'.repeat(64));
    task = await storage.update(rootId, task.taskId, task.execution.revision, controlTask(task.execution, 'start').execution);
    for (const event of ['transferred', 'verified', 'committed'] as const) {
      task = await storage.update(rootId, task.taskId, task.execution.revision, applyWorkerEvent(task.execution, {
        kind: event, sequence: task.execution.lastSequence + 1, attempt: task.execution.attempt,
      }).execution);
    }
    assert.equal(task.execution.state, 'completed');
    const other = modReadyInstance(rootId, randomUUID());
    other.summary.taskId = task.taskId;
    const stored = await storage.writeInstance(other.summary.instanceId, 0, other);
    await storage.writeInstances(0, { items: [other.summary] });
    const world = path.join(games, 'roots', rootId, '.minecraft', 'versions', other.summary.instanceId, 'saves', 'Fixture');
    await mkdir(world, { recursive: true });
    const save = path.join(world, 'level.dat');
    await writeFile(save, 'preserve this world');
    return async () => {
      assert.deepEqual(await storage.readInstance(other.summary.instanceId), stored);
      assert.deepEqual((await installer.list(rootId)).find(item => item.instanceId === other.summary.instanceId), other.summary);
      assert.deepEqual(await storage.get(rootId, task.taskId), task);
      assert.equal(await readFile(save, 'utf8'), 'preserve this world');
    };
  }
  return { create, cancel, wait, dispatch, protectPlayer, storage, installer, rootId, source, transfers: () => transfers };
}

for (const kind of ['fabric', 'quilt'] as const) {
  test(`${kind} preserves the other instance and both cancelled receipts across same-name retry`, async t => {
    const f = await fixture(t, kind);
    const verifyPlayer = await f.protectPlayer();
    const requestId = randomUUID();
    const first = await f.create(requestId);
    await f.wait(first.taskId, () => f.transfers() === 1);
    const cancelled = await f.cancel(first.taskId);
    assert.deepEqual(await f.create(requestId), first);
    const retry = await f.create(randomUUID());
    assert.notEqual(retry.taskId, first.taskId);
    await f.wait(retry.taskId, () => f.transfers() === 2);
    assert.notEqual(await f.cancel(retry.taskId), cancelled);
    const page = await f.dispatch('tasks:list', { state: 'cancelled', limit: 10 }, randomUUID());
    assert.deepEqual(page.items.map(item => item.taskId).sort(), [first.taskId, retry.taskId].sort());
    await verifyPlayer();
  });
}

for (const kind of ['forge', 'neoforge'] as const) {
  test(`${kind} rejects an unsupported Java requirement before accepting any task`, async t => {
    const f = await fixture(t, kind, 25);
    await assert.rejects(f.create(randomUUID()), { code: 'JAVA_INCOMPATIBLE' });
    assert.deepEqual(await f.storage.listTasks(f.rootId, 'install'), []);
    assert.deepEqual(await f.installer.list(f.rootId), []);
  });

  test(`${kind} cancellation waits for the owned processor child, then keeps the instance unlaunchable`, async t => {
    const f = await fixture(t, kind);
    const verifyPlayer = await f.protectPlayer();
    const events: string[] = [];
    const update = f.storage.update.bind(f.storage);
    f.storage.update = async (...args) => {
      const saved = await update(...args);
      events.push(saved.execution.state);
      return saved;
    };
    // Keep the production executor and real process lifecycle, replacing Java with a bounded, inert Node child.
    const executor = new InstallerProcessorExecutor({
      probe: { probe: async executable => ({ executable, major: f.source.javaMajor, version: String(f.source.javaMajor),
        vendor: 'fixture', architecture: 'x64', os: 'windows' }) },
      hash: { hash: async () => assert.fail('Cancelled processors cannot publish outputs') },
      validateArchive: async () => assert.fail('Cancelled processors cannot publish outputs'),
      start: (file, args, options) => {
        assert.equal(file, process.execPath);
        assert.ok(args.includes('MCP_DATA'));
        const child = spawn(process.execPath, ['-e', 'console.log("start"); setTimeout(() => process.exit(1), 30000)'], options);
        child.stdout.once('data', () => events.push('started'));
        child.once('close', () => events.push('closed'));
        return child;
      },
    });
    t.mock.method(InstallerProcessorExecutor.prototype, 'run', executor.run.bind(executor));
    const { taskId } = await f.create(randomUUID());
    await f.wait(taskId, () => events.includes('started'));
    assert.equal((await f.installer.task(f.rootId, taskId)).stage, 'processors');
    await f.cancel(taskId);
    assert.deepEqual(events.filter(event => ['started', 'cancelling', 'closed', 'cancelled'].includes(event)),
      ['started', 'cancelling', 'closed', 'cancelled']);
    const receipt = await f.dispatch('tasks:get', { taskId }, randomUUID());
    assert.equal(receipt.snapshot.state, 'cancelled');
    assert.equal(receipt.result, undefined);
    await verifyPlayer();
  });
}
