import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RootService } from '../src/services/roots/service.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { isRootsRequest, isRootsResult, rootsFailure } from '../src/shared/contracts/roots.js';
import { handleRoots } from '../src/ipc/roots.js';
import { isHandshakeResult } from '../src/shared/contracts/handshake.js';
import { negotiateHandshake } from '../src/ipc/handshake.js';
import { windowsInstallation } from './helpers/platform.js';
import { temporaryDirectory } from './helpers/installation.js';

const id = '00000000-0000-4000-8000-000000000001';
const trace = '00000000-0000-4000-8000-000000000002';
const request = { contractVersion: 1, requestId: id, payload: {} };
const entry = new URL('../src/services/workers/entry.js', import.meta.url);
interface Fixture { base: string; metadata: string; selected: string; client: StorageClient; service: RootService }
async function fixture(t: TestContext, work: (f: Fixture) => Promise<void>): Promise<void> {
  const base = await temporaryDirectory(t, 'oucl-roots-'); const metadata = path.join(base, 'metadata'); const selected = path.join(base, '游戏 数据');
  await mkdir(metadata); await mkdir(selected);
  const client = await StorageClient.open(entry, metadata);
  let f: Fixture | undefined;
  try {
    f = { base, metadata, selected, client, service: new RootService(client, [metadata]) };
    await work(f);
  } finally { await (f?.client ?? client).close(); }
}

test('root request schema accepts only an empty payload and valid correlated envelope', async () => {
  assert.ok(isRootsRequest(request));
  for (const invalid of [null, [], { ...request, extra: true }, { ...request, payload: { directory: 'C:/private' } }, { ...request, contractVersion: 2 }, { ...request, requestId: '../path' }]) assert.equal(isRootsRequest(invalid), false);
  let calls = 0;
  const action = async () => { calls++; return { items: [] }; };
  for (const [input, trusted, code] of [[request, false, 'INVALID_SENDER'], [{ ...request, payload: { directory: 'secret' } }, true, 'INVALID_ARGUMENT'], [{ ...request, contractVersion: 2 }, true, 'UNSUPPORTED_CONTRACT']] as const) {
    const result = await handleRoots(input, trusted, trace, action);
    assert.equal(result.ok, false); if (!result.ok) assert.equal(result.error.code, code);
    assert.ok(!JSON.stringify(result).includes('secret')); assert.ok(isRootsResult(result, result.requestId, 'list'));
  }
  assert.equal(calls, 0);
});

test('root results enforce labels, exact keys, channel schema and fixed error mapping', () => {
  const result = { contractVersion: 1, requestId: id, ok: true, data: { items: [{ rootId: id, label: '游戏目录 1', available: true }] } };
  assert.ok(isRootsResult(result, id, 'list')); assert.equal(isRootsResult(result, trace, 'list'), false); assert.equal(isRootsResult(result, id, 'choose'), false);
  assert.equal(isRootsResult({ ...result, data: { items: [{ rootId: id, label: 'C:/Users/private', available: true }] } }, id, 'list'), false);
  assert.equal(isRootsResult({ ...result, data: { items: [{ rootId: id, label: '游戏目录 1', available: true, directory: 'secret' }] } }, id, 'list'), false);
  assert.ok(isRootsResult({ ...result, data: { selection: 'cancelled' } }, id, 'choose'));
  const error = rootsFailure(id, 'PERMISSION_DENIED', trace);
  assert.ok(isRootsResult(error, id, 'choose'));
  if (!error.ok) assert.equal(isRootsResult({ ...error, error: { ...error.error, stack: 'private' } }, id, 'choose'), false);
  const handshake = negotiateHandshake({ ...request, payload: { supportedVersions: [1] } }, true, id, trace, ['roots.v1']);
  assert.ok(isHandshakeResult(handshake, id));
});

test('directory cancellation changes no registration and leaks no selected local path', async t => fixture(t, async f => {
  assert.deepEqual(await f.service.list(), { items: [] });
  assert.deepEqual(await f.service.choose(async () => undefined), { selection: 'cancelled' });
  assert.equal(await f.client.readInstallation(), undefined);
  assert.equal((await readdir(f.selected)).length, 0);
}));

test('native-adapter selection persists once and survives a storage-worker restart', windowsInstallation, async t => fixture(t, async f => {
  const selected = await f.service.choose(async () => f.selected); assert.equal(selected.selection, 'chosen');
  assert.ok(!JSON.stringify(selected).includes(f.selected));
  const stored = await f.client.readInstallation(); assert.ok(stored);
  await f.client.close(); f.client = await StorageClient.open(entry, f.metadata); f.service = new RootService(f.client, [f.metadata]);
  assert.equal((await f.service.list()).items[0]?.rootId, stored.data.rootId);
  assert.deepEqual(await f.service.choose(async () => { throw new Error('must not reopen dialog for fixed registration'); }), selected);
  const output = await handleRoots(request, true, trace, () => f.service.list());
  assert.ok(isRootsResult(output, id, 'list')); assert.ok(!JSON.stringify(output).includes(f.selected));
}));

test('portable default is created only for a fresh installation and never replaces an existing selection', windowsInstallation, async t => fixture(t, async f => {
  const portable = path.join(f.base, 'OUCL.games'); const first = await f.service.ensureDefault(portable);
  assert.equal(first.selection, 'chosen'); assert.equal((await f.client.readInstallation())?.data.dataDirectory, await realpath(portable));
  const other = path.join(f.base, 'other');
  assert.deepEqual(await f.service.ensureDefault(other), first);
  assert.equal((await f.client.readInstallation())?.data.dataDirectory, await realpath(portable));
  assert.deepEqual(await readdir(f.base).then(items => items.includes('other')), false);
}));

test('a blocked portable directory can be retried without replacing any files or registration', windowsInstallation, async t => fixture(t, async f => {
  const portable = path.join(f.base, 'OUCL.games'); await writeFile(portable, 'existing file');
  await assert.rejects(f.service.ensureDefault(portable), { code: 'ROOT_UNAVAILABLE' });
  assert.equal(await f.client.readInstallation(), undefined);
  await unlink(portable);
  assert.equal((await f.service.ensureDefault(portable)).selection, 'chosen');
  assert.equal((await f.client.readInstallation())?.data.dataDirectory, await realpath(portable));
}));

test('application directories, their ancestors and linked selections are rejected', windowsInstallation, async t => fixture(t, async f => {
  for (const selected of [f.metadata, f.base]) await assert.rejects(f.service.choose(async () => selected), { code: 'ROOT_OUT_OF_SCOPE' });
  const alias = path.join(f.base, 'alias'); await symlink(f.selected, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(f.service.choose(async () => alias), { code: 'ROOT_OUT_OF_SCOPE' });
  assert.equal(await f.client.readInstallation(), undefined);
}));

test('concurrent directory requests share one native selection and one stable record', windowsInstallation, async t => fixture(t, async f => {
  let calls = 0; let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = f.service.choose(async () => { calls++; await gate; return f.selected; });
  const second = f.service.choose(async () => { calls++; return f.metadata; });
  assert.equal(first, second); release();
  assert.deepEqual(await first, await second); assert.equal(calls, 1);
  assert.equal((await f.client.readInstallation())?.revision, 1);
}));

test('disconnected directory is retained and shown unavailable rather than silently replaced', windowsInstallation, async t => fixture(t, async f => {
  await f.service.choose(async () => f.selected); await rename(f.selected, path.join(f.base, 'disconnected'));
  assert.equal((await f.service.list()).items[0]?.available, false);
  assert.ok(await f.client.readInstallation());
}));

test('portable relocation opens the picker only on demand and commits the original UUID once', windowsInstallation, async t => fixture(t, async f => {
  const first = await f.service.ensureDefault(f.selected);
  const original = await f.client.readInstallation(); assert.ok(original);
  const moved = path.join(f.base, '移动后的游戏库');
  await rename(f.selected, moved);
  const other = path.join(f.base, 'another-library');
  await mkdir(path.join(other, 'roots', trace), { recursive: true });
  assert.deepEqual(await f.service.ensureDefault(moved), first);
  assert.equal((await f.service.list()).items[0]?.available, false);
  assert.deepEqual(await f.service.choose(async relocating => { assert.ok(relocating); return undefined; }, moved), { selection: 'cancelled' });
  await assert.rejects(f.service.choose(async () => other, moved), { code: 'ROOT_MISMATCH' });
  const alias = path.join(other, 'roots', original.data.rootId);
  await symlink(path.join(moved, 'roots', original.data.rootId), alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(f.service.choose(async () => other, moved), { code: 'ROOT_MISMATCH' });
  assert.deepEqual(await readdir(other), ['roots']);
  assert.deepEqual(await f.client.readInstallation(), original);
  const busy = new RootService(f.client, [f.metadata], () => undefined);
  await assert.rejects(busy.choose(async () => moved), { code: 'ROOT_BUSY' });
  assert.deepEqual(await f.client.readInstallation(), original);

  const selected = f.service.choose(async relocating => { assert.ok(relocating); return moved; }, f.selected);
  assert.equal(f.service.choose(async () => other), selected);
  assert.deepEqual(await selected, first);
  const expected = { ...original, revision: original.revision + 1, data: { ...original.data, dataDirectory: await realpath(moved) } };
  assert.deepEqual(await f.client.readInstallation(), expected);
  assert.deepEqual(await f.service.choose(async () => { throw new Error('unexpected picker'); }), first);
  await assert.rejects(f.client.relocateInstallation(original.revision, original.data), { code: 'REVISION_CONFLICT' });
  await assert.rejects(f.client.relocateInstallation(expected.revision, { ...original.data, rootId: trace }), { code: 'REVISION_CONFLICT' });
  await f.client.close(); f.client = await StorageClient.open(entry, f.metadata);
  f.service = new RootService(f.client, [f.metadata]);
  assert.deepEqual(await f.client.readInstallation(), expected);
  assert.deepEqual((await f.service.list()).items, [{ rootId: original.data.rootId, label: '游戏目录 1', available: true }]);
}));

test('the original disk returning while the chooser is open preserves its registration', windowsInstallation, async t => fixture(t, async f => {
  const chosen = await f.service.choose(async () => f.selected);
  const original = await f.client.readInstallation();
  const moved = path.join(f.base, 'moved');
  await rename(f.selected, moved);
  const other = path.join(f.base, 'unrelated'); await mkdir(other);
  assert.deepEqual(await f.service.choose(async () => { await rename(moved, f.selected); return other; }), chosen);
  assert.deepEqual(await f.client.readInstallation(), original);
  assert.deepEqual(await readdir(other), []);
}));
