import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { StorageClient } from '../../src/services/workers/storage-client.js';

/** A valid record value for tests that never perform IO through the registered path. */
export const METADATA_ONLY_DIRECTORY = 'D:\\KnitCraftTest';

/** Register removal as soon as mkdtemp succeeds, even if subsequent setup fails. */
export async function temporaryDirectory(scope: TestContext | AsyncDisposableStack, prefix: string, parent = tmpdir()): Promise<string> {
  assert.ok(prefix && path.basename(prefix) === prefix);
  const directory = await mkdtemp(path.join(parent, prefix));
  const remove = async () => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(parent));
    assert.ok(path.basename(directory).startsWith(prefix));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  };
  if ('defer' in scope) scope.defer(remove);
  else scope.after(remove);
  return directory;
}

/**
 * Exercise the real worker and record parser. Only the service-facing directory is
 * adapted on POSIX so ordinary filesystem work uses a private, absolute temp path.
 * Tests that project Windows game layouts must still use windowsInstallation.
 */
export async function installationFixture(t: TestContext, entry: string | URL, rootId: string, prefix: string, parent = tmpdir()) {
  const cleanup = new AsyncDisposableStack();
  const close = () => cleanup.disposeAsync();
  t.after(close);
  // Match RootService.checkedDirectory even when Windows TEMP contains an 8.3 alias.
  // The original directory can no longer be canonicalized after a portable move.
  const base = await realpath(await temporaryDirectory(cleanup, prefix, parent));
  const metadata = path.join(base, 'metadata');
  const games = path.join(base, 'games');
  await mkdir(metadata);
  await mkdir(games);
  const dataDirectory = process.platform === 'win32' ? games : METADATA_ONLY_DIRECTORY;
  const openStorage = async () => {
    const client = await StorageClient.open(entry, metadata);
    cleanup.defer(() => client.close());
    if (process.platform !== 'win32') {
      const read = client.readInstallation.bind(client);
      client.readInstallation = async () => {
        const record = await read();
        if (!record) return undefined;
        assert.deepEqual(record.data, { rootId, dataDirectory });
        return { ...record, data: { rootId, dataDirectory: games } };
      };
    }
    return client;
  };
  const storage = await openStorage();
  await storage.createInstallation({ rootId, dataDirectory });
  return { base, metadata, games, storage, openStorage, cleanup, close };
}
