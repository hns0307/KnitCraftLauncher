import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FileViewService } from '../../src/services/install/file-views.js';
import { ObjectStore } from '../../src/services/objects/store.js';
import type { ResourceRecord } from '../../src/services/storage/resources.js';
import { HashPool } from '../../src/services/workers/hash-pool.js';
import type { StorageClient } from '../../src/services/workers/storage-client.js';

const entry = new URL('../../src/services/workers/entry.js', import.meta.url);

/** Publish through the real object and view services, including source sidecars and a copy fallback. */
export async function publishResources(storage: StorageClient, directory: string, rootId: string) {
  const store = path.join(directory, 'store');
  const library = path.join(directory, 'resource-library');
  await mkdir(store, { recursive: true }); await mkdir(library, { recursive: true });
  const hashes = new HashPool(entry, 1);
  try {
    const objects = await ObjectStore.open(store, storage, hashes);
    try {
      const service = new FileViewService(store, objects, hashes);
      async function publish(filename: string, mode: 'copy' | 'prefer-link') {
        const body = Buffer.from('fixture-' + filename);
        const taskId = randomUUID(); const fileId = createHash('sha1').update(body).digest('hex');
        const spec = { url: 'https://cdn.modrinth.com/data/abcdefgh/versions/1234ABCD/' + filename,
          expected: { algorithm: 'sha1' as const, digest: fileId, size: body.length, provenanceId: 'modrinth:abcdefgh:1234ABCD:' + fileId },
          anchor: { kind: 'modrinth-version' as const, algorithm: 'sha256' as const, digest: 'a'.repeat(64) } };
        const staging = await objects.createStaging();
        await writeFile(staging.file, body);
        const object = await objects.commit(staging.id, spec.expected, spec.anchor);
        const item: ResourceRecord = { taskId, fileId, filename, kind: 'mod', title: filename, versionName: '1',
          projectId: 'abcdefgh', versionId: '1234ABCD', downloaded: true, size: body.length, spec, object };
        const receipt = await service.materialize(library, 'mod/' + taskId + '/' + filename, spec, object, { mode });
        return { item, body, mode: receipt.mode, file: (root: string) => path.join(root, 'resource-library', receipt.relativePath),
          target: (root: string) => path.join(root, 'store', 'objects', 'sha256', object.digest.slice(0, 2), object.digest) };
      }
      const first = await publish('example.jar', 'prefer-link');
      const second = await publish('another.jar', 'prefer-link');
      const copy = await publish('copy.jar', 'copy');
      await storage.writeResources(0, { rootId, items: [first.item, second.item, copy.item] });
      return { first, second, copy };
    } finally { await objects.close(); }
  } finally { await hashes.close(); }
}
