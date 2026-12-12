import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { handleWebExtensions } from '../../src/ipc/web-extensions.js';
import { inspectWebFile } from '../../src/services/web/classify.js';
import { WebDownloads } from '../../src/services/web/downloads.js';
import type { WebImports } from '../../src/services/web/imports.js';
import type { WebAction } from '../../src/shared/contracts/web-extensions.js';

/** Only Chromium's download callbacks and the outer window are simulated. */
export async function confirmWebPack(base: string, bytes: Buffer, imports: WebImports, cleanup: AsyncDisposableStack) {
  const directory = await mkdtemp(path.join(base, 'web-'));
  const manager = new WebDownloads(directory, { read: inspectWebFile }, imports, () => {});
  cleanup.defer(() => manager.close());
  let file = '', resumed = false, paused = false, trusted = true;
  let end!: (state: string) => void;
  const url = 'https://example.org/fixture.mrpack';
  assert.ok(manager.admit({
    getURL: () => url, getURLChain: () => [url], getFilename: () => 'fixture.mrpack',
    getTotalBytes: () => bytes.length, getReceivedBytes: () => bytes.length,
    setSavePath: target => { file = target; }, pause: () => { paused = true; }, resume: () => { resumed = true; },
    onDone: listener => { end = listener; }, onUpdated: () => {}, cancel: () => end('cancelled'),
  }));
  const row = () => manager.snapshots()[0]!;
  const downloadId = row().id;
  const request = (action: WebAction) => handleWebExtensions({ contractVersion: 1, requestId: randomUUID(), action },
    () => trusted, async () => ({ run: async (input, authorize) => {
      if (input.kind === 'download') manager.confirm(input.downloadId);
      else if (input.kind === 'installPack') await manager.installPack(input.downloadId, input.name, authorize);
      else assert.equal(input.kind, 'state');
      return { revision: 1, activeId: null, tabs: [], bookmarks: [], popup: null, downloads: manager.snapshots(), packImport: imports.hasPackImport };
    } }));
  const install = (name = 'Offline pack') => request({ kind: 'installPack', downloadId, name });
  assert.ok(paused && !resumed);
  assert.equal((await install()).ok, false);
  assert.ok((await request({ kind: 'download', downloadId })).ok && resumed);
  await writeFile(file, bytes, { flag: 'wx' });
  end('completed');
  const deadline = Date.now() + 15000;
  while (row().status === 'checking' && Date.now() < deadline) await delay(10);
  assert.equal(row().status, 'ready');
  assert.equal(row().fileKind, 'modpack');
  assert.ok(row().packPreview);
  return { manager, file, install, row, setTrusted: (value: boolean) => { trusted = value; }, state: () => request({ kind: 'state' }) };
}
