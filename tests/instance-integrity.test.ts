import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { aliasAssetViews } from '../src/core/install/plan.js';
import { isIntegrityReport } from '../src/shared/contracts/instance-integrity.js';
import { InstallArtifacts } from '../src/services/install/artifacts.js';
import { checkInstalledVanilla, requireIdleGameDirectory } from '../src/services/install/instance-integrity.js';
import { inspectVanillaFiles } from '../src/services/install/integrity-files.js';
import { FileViewService } from '../src/services/install/file-views.js';
import { restoreInstallMetadata } from '../src/services/install/installer.js';
import { artifactSpec } from '../src/services/install/metadata-object.js';
import { instanceGameLayout, versionDocuments, viewTarget, writeDerivedJson } from '../src/services/install/instance-files.js';
import { ObjectStore, storedObjectFile } from '../src/services/objects/store.js';
import type { ObjectRef } from '../src/services/objects/store.js';
import type { IndexedObject } from '../src/services/storage/object-index.js';
import type { InstanceReceipt, InstanceRecord } from '../src/services/storage/instance-records.js';
import { parseInstanceRecord } from '../src/services/storage/instance-records.js';
import { HashPool } from '../src/services/workers/hash-pool.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../src/shared/contracts/download-preferences.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const sha1 = (body: string) => createHash('sha1').update(body).digest('hex');
const envelope = <T>(data: T) => ({ schemaVersion: 1 as const, revision: 1, data });
const linkKind = process.platform === 'win32' ? 'junction' : 'dir';

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'knit-integrity-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 4 }));
  return realpath(directory);
}

/** Install inert bytes with the production plan, object store, proof writer, projections and hash worker.
 * Only path translation is local to this fixture. The Windows smoke also runs the full registered query.
 */
async function fixture(t: TestContext, missingAliases = 0) {
  const directory = await temporary(t);
  const rootId = randomUUID(), instanceId = randomUUID();
  const query = { rootId, instanceId, expectedRevision: 1 };
  const client = 'inert client', shared = 'inert library and resource';
  const asset = { hash: sha1(shared), size: shared.length };
  const aliases = Object.fromEntries(Array.from({ length: missingAliases }, (_, i) => [`minecraft/missing-${i}.ogg`, asset]));
  const assetIndexBody = JSON.stringify({ objects: { 'minecraft/example.ogg': asset, ...aliases }, virtual: true, map_to_resources: true });
  const descriptor = (body: string) => ({ sha1: sha1(body), size: body.length, url: `https://libraries.minecraft.net/${sha1(body)}.jar` });
  const body = JSON.stringify({ id: '1.20.1', mainClass: 'net.minecraft.client.main.Main', type: 'release', javaVersion: { majorVersion: 17 },
    downloads: { client: descriptor(client) }, assetIndex: { ...descriptor(assetIndexBody), id: '5',
      url: `https://piston-meta.mojang.com/v1/packages/${sha1(assetIndexBody)}/5.json` },
    libraries: [{ name: 'org.example:library:1', downloads: { artifact: descriptor(shared) } }] });
  const metadata = { versionDocuments: { '1.20.1': body }, metadataSha1ByVersion: { '1.20.1': sha1(body) }, assetIndexBody };
  const summary = { rootId, instanceId, revision: 1, taskId: randomUUID(), displayName: 'Local fixture', state: 'ready' as const,
    mcVersionId: '1.20.1', isolation: 'on' as const };
  const initial = restoreInstallMetadata({ phase: 'prepared', summary: { ...summary, state: 'installing' }, metadata });
  const template = instanceGameLayout(process.platform === 'win32' ? directory : 'C:\\fixture', summary, initial);
  const layout = { ...template, ...Object.fromEntries(Object.entries(template)
    .filter(([, value]) => typeof value === 'string' && value.startsWith(template.dataDirectory))
    .map(([key, value]) => [key, path.join(directory, ...path.win32.relative(template.dataDirectory, value).split('\\'))])) };
  const assets = path.join(layout.storeDirectory, 'views', rootId, 'assets');
  const libraries = layout.librariesDirectory;
  for (const dir of [layout.versionDirectory, assets, libraries]) await mkdir(dir, { recursive: true });
  await symlink(assets, layout.assetsDirectory, linkKind);
  const hashes = new HashPool(entry, 1);
  t.after(() => hashes.close());
  const index = new Map<string, IndexedObject>();
  const store = await ObjectStore.open(layout.storeDirectory, {
    lookup: async key => index.get(key), remember: async (key, value) => { index.set(key, value); }, clear: async () => { index.clear(); },
  }, hashes);
  const objects: Record<string, ObjectRef> = {};
  const receipts: InstanceReceipt[] = [];
  const contents = new Map([client, shared, assetIndexBody].map(value => [sha1(value), value]));
  const plan = aliasAssetViews(initial.plan, initial.version);
  try {
    for (const artifact of plan.artifacts) {
      const staged = await store.createStaging();
      await writeFile(staged.file, contents.get(artifact.sha1)!);
      const spec = artifactSpec(artifact);
      const object = await store.commit(staged.id, spec.expected, spec.anchor);
      objects[artifact.artifactId] = object;
      for (const proof of artifact.proofs.slice(1)) {
        const extra = artifactSpec(artifact, proof);
        await store.adopt(object.digest, extra.expected, extra.anchor);
      }
    }
    const views = new FileViewService(layout.storeDirectory, store, hashes);
    for (const view of plan.views) {
      if (view.path.includes('minecraft/missing-')) {
        // Model a committed receipt after an externally deleted file in both legacy projections.
        receipts.push({ ...view, mode: 'copy' });
        continue;
      }
      const target = viewTarget({ layout, assets, libraries }, view);
      const artifact = plan.artifacts.find(item => item.artifactId === view.artifactId)!;
      const receipt = await views.materialize(target.directory, target.relative, artifactSpec(artifact), objects[view.artifactId]!,
        { mode: view.area === 'libraries' ? 'prefer-link' : 'copy' });
      receipts.push({ ...view, mode: receipt.mode });
    }
  } finally { await store.close(); }
  const record = envelope(parseInstanceRecord({ metadata, objects, receipts, summary, phase: 'ready' }));
  const prepared = restoreInstallMetadata(record.data);
  await writeDerivedJson(layout.instanceJson, record);
  for (const document of versionDocuments(layout, prepared)) await writeDerivedJson(document.file, document.data);
  const storage = {
    readInstallation: async () => envelope({ rootId, dataDirectory: directory }),
    readInstance: async () => record, readInstances: async () => envelope({ items: [summary] }),
    readGameSessions: async () => undefined, get: async () => undefined,
  };
  const inspect = (signal = new AbortController().signal) => process.platform === 'win32'
    ? checkInstalledVanilla(storage, query, hashes, signal) : inspectVanillaFiles(record, prepared, layout, hashes, signal);
  return { layout, assets, libraries, inspect, storage, hashes, record, query, prepared,
    clientId: `sha1-${sha1(client)}`, sharedId: `sha1-${sha1(shared)}`, client, shared };
}

test('inspection measures independent objects and every view, leaves player data unchanged and needs no download or open store', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('No network'); });
  const f = await fixture(t);
  const files = ['saves/world/level.dat', 'config/settings.json', 'options.txt', 'mods/unknown.jar'];
  for (const name of files) {
    const file = path.join(f.layout.gameDirectory, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, name);
  }
  const before = await readdir(f.layout.dataDirectory, { recursive: true });
  const result = await f.inspect();
  assert.equal(isIntegrityReport(result, f.query), true);
  assert.deepEqual(result, { rootId: f.query.rootId, instanceId: f.query.instanceId, revision: 1,
    checked: f.prepared.plan.artifacts.length + f.prepared.plan.views.length + 2, missing: 0, corrupt: 0, unknown: 0, findings: [] });
  assert.deepEqual(await f.inspect(), result);
  assert.deepEqual((await readdir(f.layout.dataDirectory, { recursive: true })).sort(), before.sort());
  for (const name of files) assert.equal(await readFile(path.join(f.layout.gameDirectory, name), 'utf8'), name);
  assert.equal(network.mock.callCount(), 0);
  await assert.rejects(f.inspect(AbortSignal.abort()), { name: 'AbortError' });
});

test('missing entry, same-size corrupt bytes and a missing secondary proof remain distinct and are never repaired', async t => {
  const f = await fixture(t);
  await chmod(f.layout.jar, 0o600);
  await unlink(f.layout.jar);
  const original = f.record.data.objects![f.clientId]!;
  const object = storedObjectFile(f.layout.storeDirectory, original.digest);
  await chmod(object, 0o600);
  const corrupted = 'X'.repeat(f.client.length);
  await writeFile(object, corrupted);
  const shared = f.record.data.objects![f.sharedId]!;
  const folder = storedObjectFile(f.layout.storeDirectory, shared.digest) + '.sources';
  const keys = await readdir(folder);
  assert.equal(keys.length, 2);
  const proof = path.join(folder, keys.find(key => key !== shared.sourceKey + '.json')!);
  await unlink(proof);
  const report = await f.inspect();
  assert.deepEqual([report.missing, report.corrupt, report.unknown], [1, 1, 1]);
  assert.deepEqual(report.findings.map(item => [item.area, item.status, 'artifactId' in item && item.artifactId]), [
    ['object', 'corrupt', f.clientId], ['object', 'unknown', f.sharedId], ['version', 'missing', f.clientId],
  ]);
  assert.equal(JSON.stringify(report).includes(f.layout.dataDirectory), false);
  assert.equal(await readFile(object, 'utf8'), corrupted);
  await assert.rejects(lstat(f.layout.jar), { code: 'ENOENT' });
  await assert.rejects(lstat(proof), { code: 'ENOENT' });
  await writeFile(proof, '{"unexpected":true}');
  assert.deepEqual(await f.inspect(), report);
});

test('unsafe junctions and hard-linked copies stay unknown even with identical bytes, invalid derived documents are corrupt', async t => {
  const f = await fixture(t);
  const foreign = path.join(f.layout.dataDirectory, 'foreign');
  await mkdir(foreign);
  const outside = path.join(foreign, 'same.jar');
  await writeFile(outside, f.client);
  await chmod(f.layout.jar, 0o600);
  await unlink(f.layout.jar);
  await link(outside, f.layout.jar);
  await unlink(f.layout.assetsDirectory);
  await symlink(foreign, f.layout.assetsDirectory, linkKind);
  await writeFile(f.layout.versionJson, '{}');
  const report = await f.inspect();
  assert.equal(report.corrupt, 1);
  assert.equal(report.unknown, 1 + f.prepared.plan.views.filter(view => view.area === 'assets').length);
  assert.equal(report.missing, 0);
  assert.equal(report.findings[0]?.area, 'versionJson');
  assert.ok(report.findings.some(item => item.area === 'version' && item.status === 'unknown'));
  assert.deepEqual(await readdir(foreign), ['same.jar']);
  assert.equal(await readFile(outside, 'utf8'), f.client);
});

test('a missing receipt or altered projection cannot pass by relying on a matching object alone', async t => {
  const f = await fixture(t);
  const resources = path.join(f.layout.gameDirectory, 'resources', 'minecraft', 'example.ogg');
  await chmod(resources, 0o600);
  await writeFile(resources, 'x'.repeat(f.shared.length));
  const missing = f.record.data.receipts!.findIndex(item => item.area === 'version');
  f.record.data.receipts!.splice(missing, 1);
  const report = await f.inspect();
  assert.equal(report.corrupt, 1);
  assert.equal(report.unknown, 2);
  assert.ok(report.findings.some(item => item.area === 'resources' && item.status === 'corrupt'));
  assert.ok(report.findings.some(item => item.area === 'version' && item.status === 'unknown'));
  assert.equal(await readFile(f.layout.jar, 'utf8'), f.client);
});

test('a large damaged projection counts every missing entry but returns only the first 100 findings', async t => {
  const f = await fixture(t, 64);
  const report = await f.inspect();
  assert.equal(report.missing, 128);
  assert.equal(report.unknown + report.corrupt, 0);
  assert.equal(report.findings.length, 100);
  assert.equal(isIntegrityReport(report, f.query), true);
});

test('registered Windows inspection discards observations if a revision or game lease changes during the scan',
  { skip: process.platform !== 'win32' && 'Registered instances require Windows volume paths. Portable tests exercise the scanner separately.' }, async t => {
    const f = await fixture(t);
    const signal = new AbortController().signal;
    let reads = 0;
    const changing = { ...f.storage, readInstances: async () => {
      const result = await f.storage.readInstances();
      return ++reads === 1 ? result : envelope({ items: [{ ...f.record.data.summary, revision: 2 }] });
    } };
    await assert.rejects(checkInstalledVanilla(changing, f.query, f.hashes, signal), { code: 'REVISION_CONFLICT' });
    assert.equal(reads, 2);
    const lock = path.join(f.layout.gameDirectory, 'oucl.session.lock');
    let occupied = false;
    await assert.rejects(checkInstalledVanilla(f.storage, f.query, {
      hash: async (file, options) => {
        if (!occupied) { await writeFile(lock, 'new session', { flag: 'wx' }); occupied = true; }
        return f.hashes.hash(file, options);
      },
    }, signal), { code: 'INSTANCE_BUSY' });
    assert.equal(await readFile(lock, 'utf8'), 'new session');
  });

test('ownership, active sessions and foreign leases fail closed before scanning a player directory', async t => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const check = (query = f.query) => checkInstalledVanilla(f.storage, query, f.hashes, signal);
  await assert.rejects(check({ ...f.query, rootId: randomUUID() }), { code: 'ROOT_UNAVAILABLE' });
  await assert.rejects(check({ ...f.query, instanceId: randomUUID() }), { code: 'OUT_OF_SCOPE' });
  await assert.rejects(check({ ...f.query, expectedRevision: 2 }), { code: 'REVISION_CONFLICT' });
  const loader: InstanceRecord = { ...f.record.data, loader: { kind: 'fabric', version: '0.16.14' } };
  await assert.rejects(checkInstalledVanilla({ ...f.storage, readInstance: async () => envelope(loader) }, f.query, f.hashes, signal),
    { code: 'VERSION_UNSUPPORTED' });
  const sessionId = randomUUID();
  await assert.rejects(checkInstalledVanilla({ ...f.storage, readGameSessions: async () => envelope({ items: [{
    rootId: f.query.rootId, taskId: sessionId, spawned: true, stopTaskIds: [], snapshot: { sessionId, instanceId: f.query.instanceId,
      state: 'running' as const, revision: 1, startedAt: new Date().toISOString() },
  }] }) }, f.query, f.hashes, signal), { code: 'INSTANCE_BUSY' });
  const lock = path.join(f.layout.gameDirectory, 'oucl.session.lock');
  await writeFile(lock, 'foreign');
  await assert.rejects(requireIdleGameDirectory(f.layout.gameDirectory), { code: 'INSTANCE_BUSY' });
  assert.equal(await readFile(lock, 'utf8'), 'foreign');
});

test('a read-only worker pins relocation without creating the writable runtime and releases it on failure', async t => {
  const directory = await temporary(t);
  const storage = await StorageClient.open(entry, directory);
  try {
    const artifacts = new InstallArtifacts(storage, entry, () => DEFAULT_DOWNLOAD_PREFERENCES, async () => { throw new Error('no transfer'); });
    try {
      const before = await readdir(directory);
      await assert.rejects(artifacts.withReadOnlyHashes(async () => {
        assert.equal(artifacts.reserveRelocation(), undefined);
        throw new Error('injected interruption');
      }), /injected interruption/);
      assert.deepEqual(await readdir(directory), before);
      const release = artifacts.reserveRelocation();
      assert.ok(release);
      await assert.rejects(artifacts.withReadOnlyHashes(async () => {}), { code: 'ROOT_UNAVAILABLE' });
      release();
    } finally { await artifacts.close(); }
  } finally { await storage.close(); }
});
