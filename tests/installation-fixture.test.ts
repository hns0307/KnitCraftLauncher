import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import test from 'node:test';
import { HashPool } from '../src/services/workers/hash-pool.js';
import { ObjectStore } from '../src/services/objects/store.js';
import { objectStorage } from './helpers/object-storage.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { installationFixture, temporaryDirectory } from './helpers/installation.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);

test('fixture releases the real worker and temp directory when installation registration throws', async t => {
  const parent = await temporaryDirectory(t, 'oucl-init-failure-');
  const close = t.mock.method(StorageClient.prototype, 'close');
  await t.test('reject invalid registration after opening the worker', async child => {
    await assert.rejects(installationFixture(child, entry, 'invalid-id', 'case-', parent), { code: 'INVALID_RECORD' });
  });
  assert.equal(close.mock.callCount(), 1);
  assert.deepEqual(await readdir(parent), []);
});

test('portable fixture keeps the Windows storage contract across a real worker restart', async t => {
  const rootId = randomUUID();
  const f = await installationFixture(t, entry, rootId, 'oucl-registration-');
  await f.storage.close();
  const reopened = await f.openStorage();
  assert.deepEqual((await reopened.readInstallation())?.data, { rootId, dataDirectory: f.games });
  await assert.rejects(reopened.createInstallation({ rootId, dataDirectory: '/invalid/posix/path' }), { code: 'INVALID_RECORD' });
});

test('an object store startup failure releases both the storage worker and hash pool', async t => {
  const workerClose = t.mock.method(StorageClient.prototype, 'close');
  const poolClose = t.mock.method(HashPool.prototype, 'close');
  t.mock.method(ObjectStore, 'open', async () => { throw new Error('SYNTHETIC_OPEN_FAILURE'); });
  await assert.rejects(async () => {
    await using cleanup = new AsyncDisposableStack();
    await objectStorage(cleanup, 'oucl-object-init-failure-');
  }, /SYNTHETIC_OPEN_FAILURE/);
  assert.equal(workerClose.mock.callCount(), 1);
  assert.equal(poolClose.mock.callCount(), 1);
});
