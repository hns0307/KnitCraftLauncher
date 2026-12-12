import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { applyWorkerEvent, controlTask } from '../src/core/task/machine.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { InstallerService } from '../src/services/install/installer.js';
import { ModrinthClient } from '../src/services/resources/modrinth.js';
import { ResourceService } from '../src/services/resources/service.js';
import type { ResourceRecord } from '../src/services/storage/resources.js';
import type { StorageClient } from '../src/services/workers/storage-client.js';
import { installationFixture } from './helpers/installation.js';

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
const bytes = Buffer.from('offline publication fixture');
const fileId = createHash('sha1').update(bytes).digest('hex');
const rootId = randomUUID();
const points = ['unpublished', 'before-index', 'after-index', 'completed', 'missing', 'corrupt', 'no-proof', 'foreign-key'] as const;
type Point = typeof points[number];
const input = (item: ResourceRecord) => ({ projectId: item.projectId, versionId: item.versionId, fileId });
const view = (directory: string, item: ResourceRecord) => path.join(directory, 'resource-library', item.kind, item.taskId, item.filename);
function proof(directory: string, item: ResourceRecord) {
  const { digest, sourceKey } = item.object!;
  return path.join(directory, 'store', 'objects', 'sha256', digest.slice(0, 2), digest + '.sources', sourceKey + '.json');
}

/** A real object store, hash worker and file projection, with network traffic replaced by local bytes. */
async function session<T>(storage: StorageClient, work: (storage: StorageClient, installer: InstallerService) => Promise<T>) {
  try {
    const unused = async (): Promise<never> => { throw new Error('unexpected catalog access'); };
    const installer = new InstallerService(storage, entry,
      new InstallMetadataService({ resolve: unused, installRequirements: unused }, { read: unused }),
      undefined, undefined, undefined, undefined,
      async () => new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes.length) } }));
    try { return await work(storage, installer); }
    finally { await installer.close(); }
  } finally { await storage.close(); }
}

async function prepare(directory: string, storage: StorageClient, installer: InstallerService) {
  const records = new Map<Point, ResourceRecord>();
  for (const [index, point] of points.entries()) {
    const projectId = 'project' + index, versionId = 'version' + index;
    const digest = createHash('sha256').update(JSON.stringify({ projectId, versionId, fileId })).digest('hex');
    const task = await storage.accept(rootId, randomUUID(), 'download', digest);
    const record: ResourceRecord = {
      taskId: task.taskId, projectId, versionId, fileId, kind: 'mod', title: 'Local', versionName: '1',
      filename: 'test.jar', size: bytes.length, downloaded: false,
      spec: {
        url: 'https://cdn.modrinth.com/data/' + projectId + '/versions/' + versionId + '/test.jar',
        expected: { algorithm: 'sha1', digest: fileId, size: bytes.length, provenanceId: ['modrinth', projectId, versionId, fileId].join(':') },
        anchor: { kind: 'modrinth-version', algorithm: 'sha256', digest },
      },
    };
    let live = await storage.update(rootId, task.taskId, task.execution.revision, controlTask(task.execution, 'start').execution);
    const object = await installer.transferResource(record.spec, task.taskId, {});
    const advance = async (kind: 'transferred' | 'verified' | 'committed') => {
      const e = live.execution;
      live = await storage.update(rootId, task.taskId, e.revision, applyWorkerEvent(e,
        { kind, attempt: e.attempt, sequence: e.lastSequence + 1 }).execution);
    };
    await advance('transferred'); await advance('verified');
    if (point !== 'unpublished') await installer.materializeResource(record, object);
    if (point !== 'unpublished' && point !== 'before-index') {
      record.downloaded = true;
      record.object = point === 'foreign-key' ? { ...object, sourceKey: '0'.repeat(64) } : object;
    }
    records.set(point, record);
    await storage.writeResources(index, { rootId, items: [...records.values()] });
    if (point === 'completed') await advance('committed');
    if (point === 'missing' || point === 'corrupt') {
      const file = view(directory, record);
      if (!(await lstat(file)).isSymbolicLink()) await chmod(file, 0o600);
      await unlink(file);
      if (point === 'corrupt') await writeFile(file, Buffer.alloc(bytes.length));
    }
    if (point === 'no-proof') await rename(proof(directory, record), proof(directory, record) + '.backup');
  }
  return records;
}

test('download recovery across real worker restarts requires an index receipt, source proof, object and exact library view', async t => {
  const { storage: first, games: directory, openStorage } = await installationFixture(t, entry, rootId, 'knit-publication-');
  const records = await session(first, (storage, installer) => prepare(directory, storage, installer));
  let calls = 0;
  const forbidden = async (): Promise<never> => { calls++; throw new Error('recovery must not download or publish'); };
  for (const pass of [1, 2, 3]) {
    if (pass === 3) {
      const original = proof(directory, records.get('no-proof')!);
      await rename(original + '.backup', original);
      await writeFile(view(directory, records.get('corrupt')!), bytes);
      await writeFile(view(directory, records.get('missing')!), bytes);
    }
    await session(await openStorage(), async (storage, installer) => {
      const next = new ResourceService(storage, {
        transferResource: forbidden, materializeResource: forbidden, verifiedResourceFile: installer.verifiedResourceFile.bind(installer),
      }, new ModrinthClient(forbidden));
      try {
        if (pass === 1) assert.equal((await storage.get(rootId, records.get('after-index')!.taskId))!.execution.state, 'needsRecovery');
        await next.initialize();
        const library = await next.library();
        const tasks = await next.list(rootId);
        const index = (await storage.readResources())!;
        assert.equal(index.revision, points.length + (pass === 3 ? 2 : 1), 'batch changes or skip unchanged index');
        assert.equal(library.items.length, points.length);
        assert.equal(tasks.length, points.length);
        for (const [point, record] of records) {
          const item = library.items.find(item => item.taskId === record.taskId)!;
          const stored = index.data.items.find(item => item.taskId === record.taskId)!;
          const completed = point === 'after-index' || point === 'completed'
            || pass === 3 && ['missing', 'corrupt', 'no-proof'].includes(point);
          assert.equal(tasks.find(task => task.taskId === record.taskId)!.state, completed ? 'completed' : 'needsRecovery', point);
          assert.equal(item.downloaded, completed, point);
          assert.equal(stored.downloaded, completed, point);
          assert.deepEqual(stored.object, record.object);
          assert.equal(item.retryable, completed ? undefined : point === 'unpublished' || point === 'missing', point);
          if (completed) assert.deepEqual(await next.download(randomUUID(), input(record)), { taskId: record.taskId });
          else if (!item.retryable) await assert.rejects(next.download(randomUUID(), input(record)), { code: 'NEEDS_RECOVERY' });
        }
        assert.deepEqual(await readFile(view(directory, records.get('before-index')!)), bytes);
        assert.deepEqual(await readFile(view(directory, records.get('corrupt')!)), pass === 3 ? bytes : Buffer.alloc(bytes.length));
      } finally { await next.close(); }
    });
  }
  assert.equal(calls, 0);
});
