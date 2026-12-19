import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { ENGINE_SHA256, MAX_ENGINE_ZIP, createRuntimeDirectory, removeRuntimeDirectory } from '../../src/services/multiplayer/archive.js';
import { resolveSkinAgent, verifySkinAgent } from '../../src/services/skin/agent.js';
import { readRegular } from '../../src/services/storage/files.js';
import { temporaryDirectory } from '../helpers/installation.js';

// Explicit local copies of the two official releases. Neither binary is ever executed.
const directory = process.env.OUCL_COMPONENT_DIRECTORY;
if (!directory || !path.isAbsolute(directory)) throw new Error('OUCL_COMPONENT_DIRECTORY must be an absolute directory');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function archiveWorker(workerData: object, expected: boolean) {
  const worker = new Worker(path.resolve('dist/main/multiplayer-archive.cjs'), { workerData });
  const [[accepted], [code]] = await Promise.all([once(worker, 'message'), once(worker, 'exit')]);
  assert.equal(accepted, expected);
  assert.equal(code, 0);
}

test('EasyTier import retains the verified ZIP on damage and removes all runtime files on release', async t => {
  const root = await realpath(await temporaryDirectory(t, 'room-import-'));
  const source = path.join(directory, 'easytier-windows-x86_64-v2.6.4.zip');
  const destination = path.join(root, 'engine.zip');
  await archiveWorker({ action: 'import', source, destination }, true);
  const bytes = await readRegular(destination, MAX_ENGINE_ZIP);
  assert.ok(bytes && sha256(bytes) === ENGINE_SHA256);
  const damaged = path.join(root, 'damaged.zip');
  bytes[0] = bytes[0]! ^ 1;
  await writeFile(damaged, bytes, { flag: 'wx' });
  await archiveWorker({ action: 'import', source: damaged, destination }, false);
  const workspace = await createRuntimeDirectory(root);
  await archiveWorker({ action: 'prepare', zip: destination, workspace, size: bytes.length }, true);
  const entries = (await readdir(workspace, { recursive: true })).map(name => name.split(path.sep).join('/')).sort();
  const prefix = 'easytier-windows-x86_64';
  assert.deepEqual(entries, [prefix, ...['Packet.dll', 'easytier-cli.exe', 'easytier-core.exe', 'wintun.dll'].map(file => prefix + '/' + file)]);
  await removeRuntimeDirectory(root, workspace);
  await assert.rejects(stat(workspace), { code: 'ENOENT' });
  t.diagnostic(JSON.stringify({ size: bytes.length, sha256: ENGINE_SHA256, entries }));
});

test('the approved Authlib-Injector survives offline cache revalidation and rejects same-size modification', async t => {
  const root = await realpath(await temporaryDirectory(t, 'skin-agent-'));
  const signal = new AbortController().signal;
  const filename = 'authlib-injector-1.2.8.jar';
  const bytes = await readRegular(path.join(directory, filename), 1024 * 1024);
  assert.ok(bytes);
  const file = await resolveSkinAgent(root, async url => {
    assert.equal(url.href, 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/' + filename);
    return { status: 200, headers: new Headers(), body: bytes };
  }, signal);
  assert.ok(await verifySkinAgent(root, file));
  const offline = async (): Promise<never> => { throw new Error('No network'); };
  assert.equal(await resolveSkinAgent(root, offline, signal), file);
  await writeFile(file, Buffer.alloc(bytes.length));
  assert.equal(await verifySkinAgent(root, file), false);
  await assert.rejects(resolveSkinAgent(root, offline, signal), { code: 'AGENT_UNAVAILABLE' });
  t.diagnostic(JSON.stringify({ size: bytes.length, sha256: sha256(bytes) }));
});
