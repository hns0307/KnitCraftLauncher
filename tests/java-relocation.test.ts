import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, cp, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import { InstallArtifacts } from '../src/services/install/artifacts.js';
import { JavaProbe } from '../src/services/java/probe.js';
import { JavaRuntimeService, parseJavaPackage } from '../src/services/java/runtime.js';
import { ProfileService } from '../src/services/launch/profiles.js';
import { GameProcessService } from '../src/services/launch/process.js';
import type { RegisteredJava } from '../src/services/storage/launch-profiles.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../src/shared/contracts/download-preferences.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const preferences = () => ({ ...DEFAULT_DOWNLOAD_PREFERENCES, connectionsPerFile: 1 });
const samples = new Map([['bin/java.exe', Buffer.from('launcher')], ['bin/java.dll', Buffer.from('library')], ['lib/modules', Buffer.from('modules')]]);
const signal = new AbortController().signal;
const offline = { read: async () => { throw new Error('Unexpected metadata request'); } };

async function workspace(t: TestContext, preferSecondVolume = false) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'kcl-java-')));
  let destination: string | undefined;
  let storage: StorageClient | undefined;
  let artifacts: InstallArtifacts | undefined;
  async function close() {
    try { await artifacts?.close(); } finally { await storage?.close(); }
  }
  t.after(async () => {
    try { await close(); } finally {
      const owned = destination ? [base, destination] : [base];
      await Promise.all(owned.map(dir => rm(dir, { recursive: true, force: true, maxRetries: 3 })));
    }
  });
  if (preferSecondVolume) {
    const second = [process.env.RUNNER_TEMP, process.env.LOCALAPPDATA].find(dir => dir && path.isAbsolute(dir)
      && path.parse(dir).root.toLowerCase() !== path.parse(base).root.toLowerCase());
    if (second) destination = await realpath(await mkdtemp(path.join(second, 'kcl-java-')));
    t.diagnostic(destination ? 'Java fixture moved between volumes' : 'Single-volume Java fixture');
  }
  const metadata = path.join(base, 'metadata'); const old = path.join(base, 'old'); const current = path.join(destination ?? base, 'current');
  await mkdir(metadata); await mkdir(old);
  const rootId = randomUUID();
  async function open(dataDirectory: string, request: typeof fetch) {
    storage = await StorageClient.open(entry, metadata);
    if (process.platform === 'win32') {
      if (dataDirectory === old) await storage.createInstallation({ rootId, dataDirectory });
      else await storage.relocateInstallation(1, { rootId, dataDirectory });
    } else {
      // Production root records require Windows volume paths. Keep the real store, transfer journal and workers.
      storage.readInstallation = async () => ({ schemaVersion: 1, revision: 1, data: { rootId, dataDirectory } });
    }
    artifacts = new InstallArtifacts(storage, entry, preferences, request);
    return { storage, artifacts };
  }
  async function install(contents: ReadonlyMap<string, Buffer> = samples) {
    const responses = new Map<string, Buffer>();
    const files = Object.fromEntries([...contents].map(([relative, content]) => {
      const sha1 = createHash('sha1').update(content).digest('hex');
      const url = `https://piston-data.mojang.com/v1/objects/${sha1}/${path.posix.basename(relative)}`;
      responses.set(url, content);
      return [relative, { type: 'file', downloads: { raw: { url, sha1, size: content.length } } }];
    }));
    const digest = createHash('sha1').update(JSON.stringify({ files })).digest('hex');
    const pack = parseJavaPackage({ files }, digest);
    const first = await open(old, async input => {
      const bytes = responses.get(String(input)); assert.ok(bytes);
      return new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes.length) } });
    });
    const executable = await first.artifacts.prepareJava(pack, randomUUID(), signal);
    return { ...first, executable, pack };
  }
  async function move() {
    await close();
    if (destination) {
      await cp(old, current, { recursive: true, force: false, errorOnExist: true });
      await rename(old, path.join(base, 'detached'));
    } else await rename(old, current);
    return open(current, async () => { throw new Error('Unexpected download'); });
  }
  return { base, old, current, rootId, install, move };
}

async function moved(t: TestContext) {
  const ws = await workspace(t);
  const { executable, pack } = await ws.install();
  const previous: RegisteredJava = { javaId: randomUUID(), executable, major: 17, version: '17.0.15', vendor: 'fixture' };
  const external = { ...previous, javaId: randomUUID(), executable: path.join(ws.base, 'external', 'bin/java.exe') };
  const saved = { javas: [external, previous], selectedJavaId: previous.javaId, accounts: [], requests: [] };
  const { storage, artifacts } = await ws.move();
  const current = path.join(ws.current, path.relative(ws.old, executable));
  const probes: string[] = []; const registrations: string[] = [];
  const probe = new JavaProbe();
  probe.probe = async file => {
    probes.push(file);
    if (file !== current) throw new Error('Unavailable');
    return { ...previous, executable: file, architecture: 'x64', os: 'windows' };
  };
  const service = new JavaRuntimeService({ list: async () => saved, registerJava: async (file, _signal, snapshot, from) => {
    assert.deepEqual(snapshot, saved); assert.deepEqual(from, previous);
    registrations.push(file);
    return { ...previous, executable: file, javaId: randomUUID() };
  } }, artifacts, offline, probe, {}, () => false);
  return { storage, artifacts, pack, previous, external, current, probes, registrations, probe, library: ws.current,
    ensure: (abort = signal) => service.ensure(17, randomUUID(), abort) };
}

test('offline relocation uses only a registered package and its committed object proofs', async t => {
  const f = await moved(t);
  const result = await f.ensure();
  assert.equal(result.executable, f.current); assert.equal(result.version, f.previous.version);
  assert.deepEqual(f.probes, [f.previous.executable, f.external.executable, f.current]);
  assert.deepEqual(f.registrations, [f.current]);
  const digest = createHash('sha256').update(samples.get('bin/java.exe')!).digest('hex');
  const sources = path.join(f.library, 'store', 'objects', 'sha256', digest.slice(0, 2), digest + '.sources');
  await rename(sources, sources + '-removed');
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  assert.equal(f.probes.filter(file => file === f.current).length, 1);
  assert.deepEqual(f.registrations, [f.current]);
});

test('changes after the runtime copy was hashed are rejected before the first probe', async t => {
  const f = await moved(t);
  const getTransfer = f.storage.getTransfer.bind(f.storage);
  let replaced = false;
  f.storage.getTransfer = async key => {
    const transfer = await getTransfer(key);
    if (transfer?.url.endsWith('/java.exe')) {
      await chmod(f.current, 0o644); await writeFile(f.current, 'replaced after verification'); replaced = true;
    }
    return transfer;
  };
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  assert.ok(replaced); assert.ok(!f.probes.includes(f.current)); assert.deepEqual(f.registrations, []);
});

test('unexpected bytes, native role swaps, extra DLLs, links and oversized files never reach a probe', async t => {
  const f = await moved(t);
  const dll = path.join(path.dirname(f.current), 'java.dll');
  const extra = path.join(path.dirname(f.current), 'unexpected.dll');
  await chmod(f.current, 0o644); await chmod(dll, 0o644);
  await writeFile(f.current, samples.get('bin/java.dll')!);
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  await writeFile(f.current, samples.get('bin/java.exe')!);
  await writeFile(dll, 'tampered');
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  await writeFile(dll, samples.get('bin/java.dll')!);
  await writeFile(extra, samples.get('bin/java.dll')!);
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  await assert.rejects(f.artifacts.prepareJava(f.pack, randomUUID(), signal), { code: 'NEEDS_RECOVERY' });
  await rm(extra); await link(dll, extra);
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  await rm(extra); await symlink(path.dirname(f.current), extra, 'junction');
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  await rm(extra); await truncate(dll, 512 * 1024 ** 2 + 1);
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  assert.ok(!f.probes.includes(f.current)); assert.deepEqual(f.registrations, []);
});

test('lost native transfer evidence requires a pinned manifest and cancellation interrupts verification', async t => {
  const f = await moved(t);
  f.storage.getTransfer = async () => undefined;
  await assert.rejects(f.ensure(), { code: 'JAVA_INCOMPATIBLE' });
  assert.equal(await f.artifacts.prepareJava(f.pack, randomUUID(), signal), f.current);
  const controller = new AbortController();
  const lookup = f.storage.lookup.bind(f.storage);
  f.storage.lookup = async key => { controller.abort(); return lookup(key); };
  await assert.rejects(f.ensure(controller.signal), { code: 'CANCELLED' });
  assert.ok(!f.probes.includes(f.current)); assert.deepEqual(f.registrations, []);
});

test('a moved Java must match the previous measured version and vendor before registration', async t => {
  const f = await moved(t);
  const probe = f.probe.probe.bind(f.probe);
  f.probe.probe = async file => ({ ...await probe(file), version: '17.0.16' });
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  f.probe.probe = async file => ({ ...await probe(file), vendor: 'other' });
  await assert.rejects(f.ensure(), { code: 'NEEDS_RECOVERY' });
  assert.deepEqual(f.registrations, []);
});

test('external registrations and unrelated Java versions never authorize discovery in the library', async () => {
  const external: RegisteredJava = { javaId: randomUUID(), executable: 'D:/user/bin/java.exe', major: 17, version: '17.0.15', vendor: 'fixture' };
  const other = { ...external, javaId: randomUUID(), executable: `D:/old/runtimes/java/${'a'.repeat(40)}/bin/java.exe`, major: 21 as const };
  const probe = new JavaProbe(); const calls: string[] = [];
  probe.probe = async file => { calls.push(file); throw new Error('Unavailable'); };
  const service = new JavaRuntimeService({ list: async () => ({ javas: [external, other], accounts: [], requests: [] }),
    registerJava: async () => assert.fail('Unexpected registration') }, {
    findMovedJava: async () => assert.fail('No managed candidate'), prepareJava: async () => assert.fail('No download'),
  }, offline, probe, {}, () => false);
  await assert.rejects(service.ensure(17, randomUUID(), signal), { code: 'JAVA_INCOMPATIBLE' });
  assert.deepEqual(calls, [external.executable]);
});

test('registration refuses a changed second measurement before writing a new Java selection', async () => {
  const previous: RegisteredJava = { javaId: randomUUID(), executable: 'D:/old/bin/java.exe', major: 17, version: '17.0.15', vendor: 'fixture' };
  const current = 'E:/new/bin/java.exe';
  const data = { javas: [previous], selectedJavaId: previous.javaId, accounts: [], requests: [] };
  let writes = 0;
  const profiles = new ProfileService({ readLaunchProfiles: async () => ({ schemaVersion: 1, revision: 1, data }),
    writeLaunchProfiles: async () => { writes++; return { schemaVersion: 1, revision: 2, data }; } },
  { probe: async () => ({ ...previous, executable: current, vendor: 'changed', architecture: 'x64', os: 'windows' }) });
  try {
    await assert.rejects(profiles.registerJava(current, signal, data, previous), { code: 'JAVA_INVALID' });
    assert.equal(writes, 0);
  } finally { await profiles.close(); }
});

const jdk = process.env.JAVA_HOME_17_X64;
test('Windows launches the same game directory offline with a relocated managed JDK 17 image', {
  skip: process.platform !== 'win32' || !jdk ? 'Requires a Windows runner with JDK 17' : false,
}, async t => {
  const ws = await workspace(t, true);
  const run = promisify(execFile);
  const image = path.join(ws.base, 'image');
  await run(path.join(jdk!, 'bin', 'jlink.exe'), ['--add-modules', 'java.base', '--strip-debug', '--no-header-files',
    '--no-man-pages', '--output', image]);
  // A local runner image supplies the bytes for the fixture's pinned manifest and fake transport.
  const contents = new Map<string, Buffer>();
  for (const file of await readdir(image, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const source = path.join(file.parentPath, file.name);
    contents.set(path.relative(image, source).split(path.sep).join('/'), await readFile(source));
  }
  const first = await ws.install(contents);
  const original = new ProfileService(first.storage);
  const java = await original.registerJava(first.executable);
  assert.equal(java.major, 17);
  const external = { ...java, executable: path.join(ws.base, 'external', 'bin/java.exe'), javaId: randomUUID() };
  const saved = (await first.storage.readLaunchProfiles())!;
  await first.storage.writeLaunchProfiles(saved.revision, { ...saved.data, javas: [java, external] });
  await original.close();
  const instanceId = randomUUID(); const game = path.join('roots', ws.rootId, '.minecraft', 'versions', instanceId);
  const directory = path.join(ws.old, game);
  await mkdir(directory, { recursive: true });
  const source = path.join(ws.base, 'Main.java');
  await writeFile(source, `import java.nio.file.*;
    public class Main { public static void main(String[] args) throws Exception {
      Files.writeString(Path.of("opened.txt"), Files.readString(Path.of("save.txt")));
    }}`);
  await run(path.join(jdk!, 'bin', 'javac.exe'), ['--release', '17', '-d', directory, source]);
  const processes = new GameProcessService();
  async function launch(runtime: RegisteredJava, cwd: string, expected: string) {
    const plan = { executableRef: runtime.javaId, args: ['-cp', '.', 'Main'], cwd, redactedPreview: [] };
    const session = await processes.launch(instanceId, runtime.executable, 17, plan,
      { expectedVersion: runtime.version, finalize: async () => plan, commitPermit: async () => {}, recheck: async () => {} });
    assert.equal((await processes.wait(session.sessionId)).exitCode, 0);
    assert.equal(await readFile(path.join(cwd, 'opened.txt'), 'utf8'), expected);
  }
  await writeFile(path.join(directory, 'save.txt'), 'original');
  await launch(java, directory, 'original');
  await writeFile(path.join(directory, 'save.txt'), 'updated before moving');
  const current = await ws.move();
  const profiles = new ProfileService(current.storage);
  try {
    const service = new JavaRuntimeService(profiles, current.artifacts, offline, new JavaProbe(), {}, () => false);
    const relocated = await service.ensure(17, randomUUID(), signal);
    assert.equal(relocated.executable, path.join(ws.current, path.relative(ws.old, java.executable)));
    assert.equal(relocated.version, java.version);
    const updated = await profiles.list();
    assert.equal(updated.selectedJavaId, relocated.javaId);
    assert.deepEqual(updated.javas.find(item => item.javaId === external.javaId), external);
    await launch(relocated, path.join(ws.current, game), 'updated before moving');
  } finally { await profiles.close(); }
});
