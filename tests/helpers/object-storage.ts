import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ObjectStore } from '../../src/services/objects/store.js';
import { HashPool } from '../../src/services/workers/hash-pool.js';
import { StorageClient } from '../../src/services/workers/storage-client.js';
import { temporaryDirectory } from './installation.js';

const entry = new URL('../../src/services/workers/entry.js', import.meta.url);

/** Own every handle before the next fallible step, including reopen after a simulated restart. */
export async function objectStorage(cleanup: AsyncDisposableStack, prefix: string) {
  const root = await temporaryDirectory(cleanup, prefix);
  const metadata = path.join(root, 'metadata');
  const storeRoot = path.join(root, 'store');
  await mkdir(metadata);
  await mkdir(storeRoot);
  const pool = cleanup.adopt(new HashPool(entry), resource => resource.close());
  const open = async () => {
    const client = cleanup.adopt(await StorageClient.open(entry, metadata), resource => resource.close());
    const store = cleanup.adopt(await ObjectStore.open(storeRoot, client, pool), resource => resource.close());
    return { client, store };
  };
  return { root, metadata, storeRoot, pool, open, ...await open() };
}
