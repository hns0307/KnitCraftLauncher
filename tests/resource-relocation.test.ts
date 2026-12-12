import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { planRootRelocation, repairRootLinks } from '../src/services/roots/relocation.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { publishResources } from './helpers/resource-relocation.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);

async function fixture(t: TestContext) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'oucl-resource-move-')));
  const cleanup = new AsyncDisposableStack();
  t.after(() => cleanup.disposeAsync());
  cleanup.defer(() => rm(base, { recursive: true, force: true }));
  const old = path.join(base, 'before'); const moved = path.join(base, 'after');
  const rootId = randomUUID(); const metadata = path.join(base, 'metadata');
  await mkdir(path.join(old, 'roots', rootId), { recursive: true }); await mkdir(metadata);
  const storage = await StorageClient.open(entry, metadata);
  cleanup.defer(() => storage.close());
  const resources = await publishResources(storage, old, rootId);
  await rename(old, moved);
  const plan = () => planRootRelocation(storage, { rootId, dataDirectory: old }, moved);
  return { ...resources, storage, rootId, old, moved, plan };
}

test('a moved library without instances rebinds only recorded resource links and preserves copies', async t => {
  const f = await fixture(t);
  const { first, second, copy, moved, old } = f;
  const unknown = path.join(path.dirname(first.file(moved)), 'unknown.jar');
  if (first.mode === 'symlink') await symlink(first.target(old), unknown, 'file');
  const copyInfo = await lstat(copy.file(moved));
  const library = (await f.storage.readResources())!;
  await f.storage.writeResources(library.revision, { rootId: f.rootId,
    items: [{ ...first.item, downloaded: false, errorCode: 'NEEDS_RECOVERY' }, second.item, copy.item] });
  const changes = await f.plan();
  assert.equal(changes.length, [first, second].filter(r => r.mode === 'symlink').length);
  if (changes.length) {
    await assert.rejects(repairRootLinks(moved, changes, entry, () => { throw new Error('REVOKED'); }), /REVOKED/);
    assert.equal((await f.plan()).length, changes.length);
  }
  await repairRootLinks(moved, changes, entry);
  assert.deepEqual(await f.plan(), []);
  for (const row of [first, second, copy]) {
    assert.deepEqual(await readFile(row.file(moved)), row.body);
    if (row.mode === 'symlink') assert.equal(await realpath(row.file(moved)), row.target(moved));
  }
  assert.equal((await lstat(copy.file(moved))).ino, copyInfo.ino);
  if (first.mode === 'symlink') assert.equal(await readlink(unknown), first.target(old));
  const updated = (await f.storage.readResources())!;
  await f.storage.writeResources(updated.revision, { ...updated.data, rootId: randomUUID() });
  await assert.rejects(f.plan(), { code: 'INVALID_RECORD' });
});

test('missing copies stay absent and a staged resource link can resume after interruption', async t => {
  const { first, copy, moved, plan } = await fixture(t);
  await chmod(copy.file(moved), 0o600); await unlink(copy.file(moved));
  if (first.mode === 'symlink') {
    const file = first.file(moved);
    const staged = path.join(path.dirname(file), '.oucl-relocate-' + createHash('sha256').update(path.basename(file)).digest('hex'));
    await symlink(first.target(moved), staged, 'file'); await unlink(file);
  }
  await repairRootLinks(moved, await plan());
  assert.deepEqual(await readFile(first.file(moved)), first.body);
  await assert.rejects(lstat(copy.file(moved)), { code: 'ENOENT' });
  assert.deepEqual(await plan(), []);
});

test('foreign resource links, corrupt objects, hard links and mismatched proofs never permit a partial repair', async t => {
  const { first, second, moved, old, plan } = await fixture(t);
  if (first.mode !== 'symlink' || second.mode !== 'symlink') return t.skip('Requires file symlink privileges');
  const file = second.file(moved); const target = second.target(moved);
  await unlink(file); await symlink(first.target(old), file, 'file');
  await assert.rejects(plan(), { code: 'INVALID_RECORD' });
  assert.equal(await readlink(file), first.target(old));
  await unlink(file);
  if (process.platform !== 'win32') {
    // An unowned relative link can normalize to a familiar absolute target.
    const relative = path.relative(path.dirname(file), second.target(old));
    await symlink(relative, file, 'file');
    await assert.rejects(plan(), { code: 'INVALID_RECORD' });
    assert.equal(await readlink(file), relative); await unlink(file);
  }
  await symlink(second.target(old), file, 'file');
  const changes = await plan(); assert.equal(changes.length, 2);
  await chmod(target, 0o600); await writeFile(target, Buffer.alloc(second.body.length));
  await assert.rejects(repairRootLinks(moved, changes, entry), { code: 'INVALID_RECORD' });
  await writeFile(target, second.body);
  const alias = path.join(moved, 'alias'); await link(target, alias);
  await assert.rejects(repairRootLinks(moved, changes), { code: 'INVALID_RECORD' });
  await unlink(alias);
  const proof = path.join(target + '.sources', second.item.object!.sourceKey + '.json');
  await chmod(proof, 0o600);
  await writeFile(proof, JSON.stringify({ schemaVersion: 1, objectDigest: second.item.object!.digest,
    expected: second.item.spec.expected, anchor: { ...second.item.spec.anchor, digest: 'f'.repeat(64) } }));
  await assert.rejects(repairRootLinks(moved, changes), { code: 'INVALID_RECORD' });
  assert.equal(await readlink(first.file(moved)), first.target(old));
  assert.equal(await readlink(file), second.target(old));
});
