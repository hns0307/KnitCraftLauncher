import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { InstallerAdapter } from '../src/ipc/installer-adapter.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { installIdentity, InstallerService } from '../src/services/install/installer.js';
import { WebImports } from '../src/services/web/imports.js';
import { webPackImports } from '../src/services/web/pack-imports.js';
import type { StorageClient } from '../src/services/workers/storage-client.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';
import { modZip } from './fixtures/mod-zip.js';
import { confirmWebPack } from './fixtures/web-pack-download.js';
import { installationFixture } from './helpers/installation.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const rootId = randomUUID();
const offline = async (): Promise<never> => { throw new Error('Unexpected network access'); };
const pack = (dependencies: Record<string, string>, files: object[] = []) => modZip([
  ['modrinth.index.json', JSON.stringify({ formatVersion: 1, game: 'minecraft', name: 'Offline', versionId: '1.0',
    files, dependencies: { minecraft: '1.20.1', ...dependencies } })],
  ['overrides/config/fixture.properties', 'colour=green'],
  ['client-overrides/config/fixture.properties', 'colour=blue'],
]);

function barrier() {
  let signal!: () => void, resume!: () => void;
  const reached = new Promise<void>(resolve => { signal = resolve; });
  const release = new Promise<void>(resolve => { resume = resolve; });
  return { reached, resume, hold: async () => { signal(); await release; } };
}

async function settled(service: InstallerService) {
  const deadline = Date.now() + 15000;
  while (service.hasLiveInstalls() && Date.now() < deadline) await delay(10);
  assert.ok(!service.hasLiveInstalls(), 'installer did not finish');
}

async function neighbour(storage: StorageClient, games: string) {
  const task = await storage.accept(rootId, randomUUID(), 'install', 'a'.repeat(64));
  await storage.update(rootId, task.taskId, 1, { ...task.execution, revision: 2, state: 'completed', attempt: 1 });
  const instanceId = installIdentity(task.taskId, 'instance');
  const record = modReadyInstance(rootId, instanceId);
  record.summary.taskId = task.taskId;
  const saved = await storage.writeInstance(instanceId, 0, record);
  await storage.writeInstances(0, { items: [record.summary] });
  const versions = path.join(games, 'roots', rootId, '.minecraft', 'versions');
  const directory = path.join(versions, instanceId);
  await mkdir(path.join(directory, 'config'), { recursive: true });
  const file = path.join(directory, 'config', 'fixture.properties');
  await writeFile(file, 'colour=player');
  return { versions, name: record.summary.displayName, verify: async (client: StorageClient) => {
    assert.deepEqual(await client.readInstance(instanceId), saved);
    assert.deepEqual(await readdir(directory), ['config']);
    assert.equal(await readFile(file, 'utf8'), 'colour=player');
  } };
}

test('web pack preparation cannot cross revocation, plugin changes or a replaced library while waiting for Java metadata', { timeout: 60000 }, async t => {
  const f = await installationFixture(t, entry, rootId, 'web-pack-preparation-');
  const other = await neighbour(f.storage, f.games);
  const disabled = new Set<string>();
  const read = f.storage.readInstallation.bind(f.storage);
  let changed = false;
  f.storage.readInstallation = async () => {
    const current = await read();
    return current && changed ? { ...current, revision: current.revision + 1 } : current;
  };
  let gate = barrier();
  const metadata = new InstallMetadataService({
    installRequirements: async () => { await gate.hold(); return { javaMajor: 17, source: 'official' }; },
    resolve: offline,
  }, { read: offline });
  const service = new InstallerService(f.storage, entry, metadata, undefined, undefined, undefined, undefined, offline);
  f.cleanup.defer(() => service.close());
  const imports = new WebImports(webPackImports(f.storage, service, offline, id => !disabled.has(id)));
  const bytes = pack({ 'fabric-loader': '0.16.14' });
  const web = await confirmWebPack(f.base, bytes, imports, f.cleanup);
  assert.equal(web.row().packPreview?.loader, 'fabric-loader 0.16.14');
  f.cleanup.defer(() => gate.resume());
  for (const reason of ['sender', 'oucl.pack-import', 'oucl.fabric', 'root', 'close']) {
    gate = barrier();
    const pending = web.install();
    assert.ok(await Promise.race([gate.reached.then(() => true), pending.then(() => false)]), 'unexpected early response');
    assert.equal(web.row().packTaskId, null);
    assert.throws(() => web.manager.cancel(web.row().id), { code: 'UNAVAILABLE' });
    await assert.rejects(web.manager.remove(web.row().id), { code: 'UNAVAILABLE' });
    assert.equal((await web.install()).ok, false);
    if (reason === 'sender') web.setTrusted(false);
    else if (reason === 'root') changed = true;
    else if (reason === 'close') await web.manager.close();
    else disabled.add(reason);
    gate.resume();
    const result = await pending;
    assert.ok(!result.ok);
    assert.equal(result.error, reason === 'root' ? 'INSTANCE_CHANGED' : reason.startsWith('oucl.') ? 'UNSUPPORTED_IMPORT' : 'INVALID_SENDER');
    assert.equal(web.row().packTaskId, null);
    assert.equal(web.row().note, null);
    assert.equal((await f.storage.listTasks(rootId, 'install')).length, 1, 'only the pre-existing instance may have a task');
    assert.equal((await service.list(rootId)).length, 1);
    if (reason === 'oucl.pack-import') {
      const state = await web.state();
      assert.ok(state.ok && !state.data.packImport);
    }
    disabled.clear(); changed = false; web.setTrusted(true);
    if (reason !== 'close') assert.deepEqual(await readFile(web.file), bytes);
  }
  await assert.rejects(readFile(web.file), { code: 'ENOENT' });
  await other.verify(f.storage);
});

test('one confirmed website download survives accepted cancellation and failed retry without changing another instance', { timeout: 60000 }, async t => {
  const f = await installationFixture(t, entry, rootId, 'web-pack-retry-');
  const other = await neighbour(f.storage, f.games);
  const received = barrier();
  const metadata = new InstallMetadataService({
    installRequirements: async () => ({ javaMajor: 17, source: 'official' }),
    resolve: async () => { await received.hold(); throw new Error('offline fixture'); },
  }, { read: offline });
  const open = (storage: StorageClient) => {
    const service = new InstallerService(storage, entry, metadata, undefined, undefined, undefined, undefined, offline);
    f.cleanup.defer(() => service.close());
    return service;
  };
  const service = open(f.storage);
  const adapter = new InstallerAdapter(service, f.storage);
  const dispatch = adapter.dispatcher(1, () => {});
  f.cleanup.defer(() => adapter.close());
  let enabled = false;
  const imports = new WebImports(webPackImports(f.storage, service, offline, () => enabled));
  const bytes = pack({});
  const web = await confirmWebPack(f.base, bytes, imports, f.cleanup);
  f.cleanup.defer(() => received.resume());
  const disabled = await web.install();
  assert.ok(!disabled.ok && disabled.error === 'UNSUPPORTED_IMPORT');
  enabled = true;
  const accepted = barrier();
  f.cleanup.defer(() => accepted.resume());
  const accept = f.storage.accept.bind(f.storage);
  f.storage.accept = async (...args) => {
    const task = await accept(...args);
    f.storage.accept = accept;
    await accepted.hold();
    return task;
  };
  const pending = web.install();
  await accepted.reached;
  web.setTrusted(false);
  accepted.resume();
  const revoked = await pending;
  assert.ok(!revoked.ok && revoked.error === 'INVALID_SENDER');
  web.setTrusted(true);
  const state = await web.state();
  assert.ok(state.ok);
  const original = state.data.downloads[0]!.packTaskId!;
  assert.ok(original && original === web.row().packTaskId);
  await received.reached;
  const duplicate = await web.install();
  assert.ok(!duplicate.ok && duplicate.error === 'REQUEST_CONFLICT');
  assert.equal(web.row().packTaskId, original);
  const cancellation = await dispatch('tasks:control', { taskId: original, action: 'cancel' }, randomUUID());
  assert.ok(cancellation.accepted);
  received.resume();
  await settled(service);
  assert.equal((await dispatch('tasks:get', { taskId: original }, randomUUID())).snapshot.state, 'cancelled');
  const conflict = await web.install(other.name);
  assert.ok(!conflict.ok && conflict.error === 'FILE_EXISTS');
  assert.equal(web.row().packTaskId, original);
  assert.equal((await service.list(rootId)).length, 2);
  await other.verify(f.storage);
  const retry = await web.install();
  assert.ok(retry.ok);
  const next = retry.data.downloads[0]!.packTaskId!;
  assert.ok(next && next !== original);
  await settled(service);
  assert.equal((await dispatch('tasks:get', { taskId: next }, randomUUID())).snapshot.state, 'failed');
  assert.deepEqual(await readFile(web.file), bytes);
  await other.verify(f.storage);
  await web.manager.close();
  await service.close();
  await f.storage.close();
  const reopened = await f.openStorage();
  const restarted = open(reopened);
  await restarted.initialize();
  const ids = new Set<string>();
  for (const [id, expected] of [[original, 'cancelled'], [next, 'failed']] as const) {
    const { task, instance } = await restarted.task(rootId, id);
    assert.equal(task.execution.state, expected);
    assert.ok(instance && instance.state === expected && instance.isolation === 'on');
    ids.add(instance.instanceId);
    await assert.rejects(restarted.prepareLaunch(instance.instanceId, instance.revision,
      new AbortController().signal), { code: 'INSTANCE_NOT_FOUND' });
  }
  assert.equal(ids.size, 2);
  assert.equal((await readdir(other.versions)).length, 1);
  await assert.rejects(readFile(web.file), { code: 'ENOENT' });
  await other.verify(reopened);
});

test('confirmed synthetic pack publishes a verified resource ZIP and only the client overrides in the chosen namespace', async t => {
  const f = await installationFixture(t, entry, rootId, 'web-pack-archive-');
  const other = await neighbour(f.storage, f.games);
  const resource = modZip([
    ['pack.mcmeta', JSON.stringify({ pack: { pack_format: 15, description: 'Synthetic' } })],
    ['assets/fixture/lang/en_us.json', '{"fixture":"local"}'],
  ]);
  const hash = (algorithm: string) => createHash(algorithm).update(resource).digest('hex');
  const hashes = { sha1: hash('sha1'), sha512: hash('sha512') };
  const filename = 'local.zip';
  const url = 'https://cdn.modrinth.com/data/project1/versions/version1/' + filename;
  const bytes = pack({}, [{ path: 'resourcepacks/' + filename, fileSize: resource.length, hashes,
    downloads: ['https://unused.example.org/ignored.zip'] }]);
  const requests: string[] = [];
  const transport: typeof fetch = async (input, options) => {
    requests.push(String(input));
    if (String(input) === url) return new Response(new Uint8Array(resource), { headers: { 'content-length': String(resource.length) } });
    assert.equal(String(input), 'https://api.modrinth.com/v2/version_files');
    assert.equal(options?.method, 'POST');
    assert.deepEqual(JSON.parse(String(options?.body)), { hashes: [hashes.sha512], algorithm: 'sha512' });
    return Response.json({ [hashes.sha512]: {
      project_id: 'project1', id: 'version1', name: 'Local', version_number: '1', version_type: 'release',
      date_published: '2026-01-01T00:00:00Z', loaders: ['minecraft'], game_versions: ['1.20.1'], dependencies: [],
      files: [{ filename, url, size: resource.length, primary: true, hashes }],
    } });
  };
  const metadata = new InstallMetadataService({ resolve: offline, installRequirements: offline }, { read: offline });
  const service = new InstallerService(f.storage, entry, metadata, undefined, undefined, undefined, undefined, transport);
  f.cleanup.defer(() => service.close());
  const taskId = randomUUID();
  const game = path.join(other.versions, installIdentity(taskId, 'instance'));
  // The isolated directory replaces Windows game layout and launch. Staging, object
  // verification, file publication and the browser confirmation path are production code.
  const imports = new WebImports(webPackImports(f.storage, {
    task: offline,
    transferResource: service.transferResource.bind(service),
    async createFromPack(_request, input, attached, beforeAccept) {
      assert.equal(input.isolation, 'on');
      assert.equal(input.rootId, rootId);
      assert.equal(input.mcVersionId, '1.20.1');
      assert.ok(beforeAccept && attached.stage);
      beforeAccept(await f.storage.readInstallation());
      const controller = new AbortController();
      await attached.stage(controller.signal);
      await mkdir(game);
      await attached.publish(game, controller.signal);
      return { taskId };
    },
  }, transport, () => true));
  const web = await confirmWebPack(f.base, bytes, imports, f.cleanup);
  assert.equal(web.row().packPreview?.overrides, 2);
  const result = await web.install();
  assert.ok(result.ok);
  assert.equal(result.data.downloads[0]!.packTaskId, taskId);
  assert.deepEqual(requests, ['https://api.modrinth.com/v2/version_files', url]);
  assert.deepEqual((await readdir(game)).sort(), ['config', 'resourcepacks']);
  const installed = path.join(game, 'resourcepacks', filename);
  assert.deepEqual(await readFile(installed), resource);
  const stat = await lstat(installed);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  assert.equal(await readFile(path.join(game, 'config', 'fixture.properties'), 'utf8'), 'colour=blue');
  await web.manager.close();
  await service.close();
  // Opt in with an absolute, operator-selected JDK. Only our reader runs. The ZIP
  // is opened as data without adding any imported content to the class path.
  const java = process.env.OUCL_WEB_PACK_JAVA;
  if (java) {
    assert.ok(path.isAbsolute(java));
    const executable = await realpath(java);
    assert.ok((await lstat(executable)).isFile());
    const source = path.join(process.env.OUCL_SOURCE_ROOT ?? process.cwd(), 'tests', 'fixtures', 'WebPackReader.java');
    const empty = await mkdtemp(path.join(f.base, 'classpath-'));
    const { stdout } = await promisify(execFile)(executable, ['--class-path', empty, source], {
      cwd: game, windowsHide: true, timeout: 30000, maxBuffer: 65536,
      env: { SystemRoot: process.env.SystemRoot, TEMP: f.base, TMP: f.base },
    });
    assert.equal(stdout.trim(), 'Synthetic ZIP and override verified');
    t.diagnostic(stdout.trim());
  }
  await other.verify(f.storage);
});
