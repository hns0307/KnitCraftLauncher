import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { ModrinthClient } from '../src/services/resources/modrinth.js';
import { ResourceService } from '../src/services/resources/service.js';
import { StorageClient } from '../src/services/workers/storage-client.js';
import { InstallerService, restoreInstallMetadata } from '../src/services/install/installer.js';
import { InstallMetadataService } from '../src/services/catalog/install-metadata.js';
import { addLibraryAddon } from '../src/services/resources/instance-addon.js';
import { instanceGameLayout } from '../src/services/install/instance-files.js';
import { modReadyInstance } from './fixtures/mod-ready-instance.js';
import { modZip } from './fixtures/mod-zip.js';
import { DownloadError } from '../src/services/download/types.js';
import { isResourcePayload, isResourceResult, ResourceContractError } from '../src/shared/contracts/resources.js';
import type { ResourceDispatcher, ResourceChannel } from '../src/shared/contracts/resources.js';
import { handleResources } from '../src/ipc/resources.js';
import type { DownloadSpec, TransferOptions } from '../src/services/download/types.js';

const projectId = 'abcdefgh'; const versionId = '1234ABCD'; const bytes = Buffer.from('trusted fixture');
const fileId = createHash('sha1').update(bytes).digest('hex');
const input = { projectId, versionId, fileId };
function version(url = `https://cdn.modrinth.com/data/${projectId}/versions/${versionId}/example.jar`) {
  return { id: versionId, project_id: projectId, name: 'Example 1', game_versions: ['1.20.1'], loaders: ['fabric'], files: [{ filename: 'example.jar', size: bytes.length, primary: true, hashes: { sha1: fileId }, url }] };
}
function client(override?: (url: URL) => unknown): ModrinthClient {
  return new ModrinthClient(async (request, init) => {
    const url = new URL(String(request)); assert.equal(url.origin, 'https://api.modrinth.com'); assert.equal(init?.redirect, 'error');
    const custom = override?.(url);
    if (custom instanceof Response) return custom;
    let data = custom;
    if (!data) data = url.pathname.endsWith('/search') ? { hits: [{ project_id: projectId, title: 'Example', author: 'Author', description: 'Description', downloads: 20, project_type: 'mod' }], total_hits: 1, offset: 0 }
      : url.pathname.endsWith(`/project/${projectId}`) ? { id: projectId, project_type: 'mod', title: 'Example' }
      : url.pathname.endsWith(`/project/${projectId}/version`) ? [version()] : version();
    return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
  });
}
test('Modrinth search/version/file projection retains compatibility and re-fetches trusted source hashes', async () => {
  const api = client(url => { if (url.pathname.endsWith('/search')) { assert.deepEqual(JSON.parse(url.searchParams.get('facets')!), [['project_type:mod'], ['versions:1.20.1'], ['categories:fabric']]); } return undefined; });
  assert.equal((await api.search({ kind: 'mod', query: 'Example', gameVersion: '1.20.1', loader: 'fabric', offset: 0 })).items[0]?.projectId, projectId);
  const versions = await api.versions({ projectId, gameVersion: '1.20.1', loader: 'fabric' }); assert.equal(versions.items[0]?.files[0]?.fileId, fileId);
  assert.equal(JSON.stringify(versions).includes('https://'), false);
  const chosen = await api.select(input); assert.equal(chosen.spec.expected.digest, fileId); assert.equal(chosen.spec.anchor.kind, 'modrinth-version');
});
test('resource API rejects unsafe origins, mismatched ownership, filenames, invalid metadata and rate limits', async () => {
  await assert.rejects(client(url => url.pathname.includes('/v2/version/') ? version('https://example.com/malware.jar') : undefined).select(input), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(client(url => url.pathname.includes('/v2/version/') ? { ...version(), project_id: 'wrong123' } : undefined).select(input));
  await assert.rejects(client(url => url.pathname.includes('/v2/version/') ? { ...version(), files: [{ ...version().files[0], filename: '../bad.jar' }] } : undefined).select(input));
  const limited = client(() => new Response('', { status: 429, headers: { 'retry-after': '1' } }));
  await assert.rejects(limited.search({ kind: 'shader', query: '', gameVersion: '', loader: '', offset: 0 }), { code: 'RETRY_LATER' });
  await assert.rejects(limited.search({ kind: 'shader', query: '', gameVersion: '', loader: '', offset: 0 }), { code: 'RETRY_LATER' });
  await assert.rejects(client(() => new Response('x', { headers: { 'content-length': String(9 * 1024 ** 2) } })).versions({ projectId, gameVersion: '', loader: '' }), { code: 'NETWORK_FAILED' });
});
test('resource IPC validates sender, correlation, bounded filters and strict DTOs before effects', async () => {
  assert.ok(isResourcePayload(input, 'resources:download')); assert.equal(isResourcePayload({ ...input, url: 'https://example.com' }, 'resources:download'), false);
  assert.equal(isResourcePayload({}, 'bad' as ResourceChannel), false);
  let calls = 0; const dispatch: ResourceDispatcher = async () => { calls++; throw new Error('private path and token'); };
  const id = randomUUID(); const envelope = { contractVersion: 1, requestId: id, payload: input };
  const denied = await handleResources('resources:download', envelope, false, id, dispatch); assert.ok(!denied.ok); assert.equal(denied.error.code, 'INVALID_SENDER'); assert.equal(calls, 0);
  const failed = await handleResources('resources:download', envelope, true, id, dispatch); assert.ok(isResourceResult(failed, id, 'resources:download')); assert.equal(JSON.stringify(failed).includes('private'), false);
  const leaked = await handleResources('resources:library', { ...envelope, payload: {} }, true, id, (async () => ({ items: [], path: 'private' })) as unknown as ResourceDispatcher); assert.equal(leaked.ok, false);
  const accepted = await handleResources('resources:download', envelope, true, id, (async () => ({ taskId: id })) as unknown as ResourceDispatcher);
  assert.ok(accepted.ok); assert.ok(isResourceResult(accepted, id, 'resources:download'));
});

const entry = new URL('../src/services/workers/entry.js', import.meta.url);
async function fixture(work: (storage: StorageClient, root: string, metadata: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'oucl-resource-test-')); const metadata = path.join(root, 'metadata'); const games = path.join(root, 'games'); await mkdir(metadata); await mkdir(games);
  const storage = await StorageClient.open(entry, metadata);
  try { await storage.createInstallation({ rootId: projectRoot, dataDirectory: games }); await work(storage, root, metadata); }
  finally { await storage.close(); assert.ok(path.basename(root).startsWith('oucl-resource-test-')); await rm(root, { recursive: true, force: true }); }
}
const projectRoot = '00000000-0000-4000-8000-000000000001';
async function settled(service: ResourceService, id: string): Promise<string> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) { const result = await service.get(projectRoot, id); if (result && ['completed', 'failed', 'cancelled', 'needsRecovery'].includes(result.snapshot.state)) return result.snapshot.state; await new Promise(r => setTimeout(r, 10)); }
  throw new Error('RESOURCE_TASK_TIMEOUT');
}
test('download acceptance deduplicates, tasks publish only verified resources and survive worker reopen', async () => fixture(async (storage, _root, metadata) => {
  let writes = 0;
  const effects = { transferResource: async (spec: DownloadSpec, _id: string, options: TransferOptions) => { options.onProgress?.(spec.expected.size, spec.expected.size); return { digest: 'a'.repeat(64), sourceKey: 'b'.repeat(64), size: spec.expected.size }; }, materializeResource: async () => { writes++; } };
  const service = new ResourceService(storage, effects, client()); const request = randomUUID();
  const accepted = await service.download(request, input); assert.equal((await service.download(request, input)).taskId, accepted.taskId);
  assert.equal(await settled(service, accepted.taskId), 'completed'); assert.equal(writes, 1); assert.equal((await service.library()).items[0]?.downloaded, true);
  assert.equal(JSON.stringify(await service.library()).includes('https://'), false);
  await assert.rejects(service.get(randomUUID(), accepted.taskId), { code: 'NEEDS_RECOVERY' });
  await service.close(); await storage.close();
  const reopened = await StorageClient.open(entry, metadata);
  try { const next = new ResourceService(reopened, effects, client()); await next.initialize(); assert.equal((await next.library()).items[0]?.fileId, fileId); assert.equal((await next.list(projectRoot))[0]?.state, 'completed'); await next.close(); }
  finally { await reopened.close(); }
}));
test('hash failures never publish resources and an explicit retry can complete from shared bytes', async () => fixture(async storage => {
  let failing = true; let writes = 0;
  const service = new ResourceService(storage, { transferResource: async spec => { if (failing) throw new DownloadError('HASH_MISMATCH'); return { digest: 'a'.repeat(64), sourceKey: 'b'.repeat(64), size: spec.expected.size }; }, materializeResource: async () => { writes++; } }, client());
  const first = await service.download(randomUUID(), input); assert.equal(await settled(service, first.taskId), 'failed'); assert.equal(writes, 0); assert.equal((await service.library()).items[0]?.downloaded, false);
  failing = false; const retry = await service.download(randomUUID(), input); assert.notEqual(retry.taskId, first.taskId); assert.equal(await settled(service, retry.taskId), 'completed'); assert.equal(writes, 1); await service.close();
}));
test('resource cancellation waits for transfer cleanup, and interrupted ownership remains visible', async () => fixture(async storage => {
  let cleaned = false;
  const service = new ResourceService(storage, { transferResource: async (_spec, _id, options) => {
    await new Promise<void>(resolve => { if (options.signal?.aborted) resolve(); else options.signal?.addEventListener('abort', () => { resolve(); }, { once: true }); });
    cleaned = true; throw new DownloadError('CANCELLED');
  }, materializeResource: async () => { throw new Error('must not publish'); } }, client());
  const accepted = await service.download(randomUUID(), input); await service.cancel(projectRoot, accepted.taskId); assert.ok(cleaned); assert.equal(await settled(service, accepted.taskId), 'cancelled'); await service.close();
  const item = (await storage.readResources())!.data.items[0]!;
  const task = await storage.accept(projectRoot, randomUUID(), 'download', 'c'.repeat(64));
  const current = (await storage.readResources())!; await storage.writeResources(current.revision, { rootId: projectRoot, items: [...current.data.items, { ...item, taskId: task.taskId }] });
  const recovered = new ResourceService(storage, { transferResource: async () => { throw new ResourceContractError('UNAVAILABLE'); }, materializeResource: async () => {} }, client());
  await recovered.initialize(); assert.equal((await recovered.get(projectRoot, task.taskId))?.snapshot.state, 'needsRecovery'); await recovered.close();
}));

test('resource failures persist the distinct disk, network, rate and digest error codes after reopening', async () => fixture(async (storage, _root, metadata) => {
  const codes = ['DISK_FULL', 'DISK_PERMISSION', 'NETWORK_FAILED', 'RETRY_LATER', 'HASH_MISMATCH'] as const;
  let index = 0;
  const effects = { transferResource: async () => { throw new DownloadError(codes[index]!); }, materializeResource: async () => {} };
  const service = new ResourceService(storage, effects, client());
  for (const code of codes) {
    const { taskId } = await service.download(randomUUID(), input);
    assert.equal(await settled(service, taskId), 'failed');
    assert.equal((await service.library()).items.find(item => item.taskId === taskId)?.errorCode, code);
    index++;
  }
  await service.close(); await storage.close();
  const reopened = await StorageClient.open(entry, metadata); const next = new ResourceService(reopened, effects, client());
  try { await next.initialize(); assert.deepEqual((await next.library()).items.map(item => item.errorCode), codes); }
  finally { await next.close(); await reopened.close(); }
}));

test('an interrupted download retries the original file only when the private publication location is empty', async () => fixture(async (storage, root, metadata) => {
  const selected = await client().select(input);
  const previous = await storage.accept(projectRoot, randomUUID(), 'download', 'd'.repeat(64));
  await storage.writeResources(0, { rootId: projectRoot, items: [{ ...input, taskId: previous.taskId, kind: 'mod', title: 'Interrupted',
    versionName: '1', filename: selected.filename, size: bytes.length, downloaded: false, spec: selected.spec }] });
  await storage.close();
  const reopened = await StorageClient.open(entry, metadata); let published = 0;
  const next = new ResourceService(reopened, { transferResource: async () => ({ digest: 'a'.repeat(64), sourceKey: 'b'.repeat(64), size: bytes.length }),
    materializeResource: async () => { published++; } }, client());
  try {
    await next.initialize(); assert.equal((await next.library()).items[0]?.retryable, true);
    const parent = path.join(root, 'games', 'resource-library', 'mod', previous.taskId); await mkdir(parent, { recursive: true });
    const file = path.join(parent, selected.filename); await writeFile(file, bytes);
    assert.equal((await next.library()).items[0]?.retryable, false);
    await assert.rejects(next.download(randomUUID(), input), { code: 'NEEDS_RECOVERY' }); assert.equal(published, 0);
    await unlink(file); const request = randomUUID(); const retry = await next.download(request, input);
    assert.notEqual(retry.taskId, previous.taskId); assert.equal(await settled(next, retry.taskId), 'completed');
    assert.deepEqual(await next.download(request, input), retry); assert.deepEqual(await next.download(randomUUID(), input), retry);
    assert.equal((await next.get(projectRoot, previous.taskId))?.snapshot.state, 'needsRecovery'); assert.equal(published, 1);
  } finally { await next.close(); await reopened.close(); }
}));

test('verified library ZIPs reach only the chosen isolated instance and the source remains reusable', async () => fixture(async (storage, root) => {
  const dataDirectory = path.join(root, 'games'); const instanceId = randomUUID();
  const instance = modReadyInstance(projectRoot, instanceId);
  const indexBody = instance.metadata!.assetIndexBody;
  const indexId = 'sha1-' + createHash('sha1').update(indexBody).digest('hex');
  instance.objects![indexId] = { digest: createHash('sha256').update(indexBody).digest('hex'), size: Buffer.byteLength(indexBody), sourceKey: 'd'.repeat(64) };
  instance.receipts!.push({ area: 'assets', path: 'indexes/5.json', artifactId: indexId, mode: 'copy' });
  await storage.writeInstance(instanceId, 0, instance);
  const directory = instanceGameLayout(dataDirectory, instance.summary, restoreInstallMetadata(instance)).gameDirectory;
  await mkdir(directory, { recursive: true });
  const body = modZip([['pack.mcmeta', '{}'], ['shaders/test.fsh', 'fixture']]);
  const digest = createHash('sha1').update(body).digest('hex');
  const unused = async (): Promise<never> => { throw new Error('unexpected catalog request'); };
  const installer = new InstallerService(storage, entry, new InstallMetadataService({ resolve: unused, installRequirements: unused }, { read: unused }),
    undefined, undefined, undefined, undefined, async () => new Response(new Uint8Array(body), { headers: { 'content-length': String(body.length) } }));
  try {
    for (const kind of ['resourcepack', 'shader'] as const) {
      const project = kind === 'shader' ? 'shader01' : 'texture1'; const filename = kind + '.zip';
      const api = client(url => url.pathname.includes('/project/') ? { id: project, project_type: kind, title: kind } :
        { ...version(), project_id: project, files: [{ filename, size: body.length, primary: true, hashes: { sha1: digest },
          url: 'https://cdn.modrinth.com/data/' + project + '/versions/' + versionId + '/' + filename }] });
      const service = new ResourceService(storage, installer, api);
      try {
        const { taskId } = await service.download(randomUUID(), { projectId: project, versionId, fileId: digest });
        assert.equal(await settled(service, taskId), 'completed');
        const request = { taskId, instanceId, expectedRevision: 1 };
        assert.ok(isResourcePayload(request, 'resources:addToInstance')); assert.equal(isResourcePayload({ ...request, path: filename }, 'resources:addToInstance'), false);
        await assert.rejects(addLibraryAddon(storage, installer, { ...request, expectedRevision: 2 }, () => true), { code: 'INSTANCE_CHANGED' });
        const lock = path.join(directory, 'oucl.session.lock'); await writeFile(lock, 'owned');
        await assert.rejects(addLibraryAddon(storage, installer, request, () => true), { code: 'INSTANCE_BUSY' }); await unlink(lock);
        assert.deepEqual(await addLibraryAddon(storage, installer, request, () => true), { instanceId });
        const installed = path.join(directory, kind === 'shader' ? 'shaderpacks' : 'resourcepacks', filename);
        assert.deepEqual(await readFile(installed), body); await writeFile(installed, 'user bytes');
        await assert.rejects(addLibraryAddon(storage, installer, request, () => true), { code: 'FILE_EXISTS' });
        assert.equal(await readFile(installed, 'utf8'), 'user bytes');
        assert.deepEqual(await readFile(path.join(dataDirectory, 'resource-library', kind, taskId, filename)), body);
        const record = (await storage.readResources())!.data.items.find(item => item.taskId === taskId)!;
        assert.equal(record.downloaded, true);
        if (kind === 'shader') {
          const source = await installer.verifiedResourceFile(projectRoot, record);
          await chmod(source.file, 0o600); await writeFile(source.file, Buffer.alloc(body.length)); await unlink(installed);
          await assert.rejects(addLibraryAddon(storage, installer, request, () => true), { code: 'HASH_MISMATCH' });
          await assert.rejects(readFile(installed), { code: 'ENOENT' });
        }
      } finally { await service.close(); }
    }
  } finally { await installer.close(); }
}));
