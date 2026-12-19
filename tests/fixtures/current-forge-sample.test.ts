import assert from 'node:assert/strict';
import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { FIXED_PACK_SHA256, FIXED_PACK_SIZE } from '../../src/core/packs/fixed-preview.js';
import { readVerifiedArchiveEntries } from '../../src/services/install/native-archive.js';
import { prepareMrpackImport } from '../../src/services/packs/mrpack-import.js';
import { inspectWebFile } from '../../src/services/web/classify.js';
import { temporaryDirectory } from '../helpers/installation.js';
import { prepareCurrentForgeSample } from './current-forge-sample.js';

test('the web importer accepts a separate Forge 1.20.1 sample with the original Mod and overrides', async t => {
  const dataDirectory = await realpath(await temporaryDirectory(t, 'kcl-forge-sample-'));
  const file = path.join(dataDirectory, 'forge-test.mrpack');
  await writeFile(file, await prepareCurrentForgeSample('47.4.32'));
  const proof = await inspectWebFile(file, path.basename(file));
  assert.equal(proof.kind, 'modpack');
  assert.equal(proof.archiveRejected, false);
  assert.notEqual(proof.sha256, FIXED_PACK_SHA256);
  assert.deepEqual(proof.packPreview, { name: 'OUCL PE Forge Smoke', minecraft: '1.20.1', loader: 'forge 47.4.32',
    required: 1, optional: 0, overrides: 2 });
  const offline = async (): Promise<never> => { throw new Error('Unexpected download during pack preparation'); };
  const pack = await prepareMrpackImport({ file, proof }, { dataDirectory, transport: offline, transferResource: offline });
  assert.equal(pack.sha256, proof.sha256);
  assert.equal(pack.mcVersionId, '1.20.1');
  assert.deepEqual(pack.loader, { kind: 'forge', version: '47.4.32' });

  const sample = path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd(), 'docs/work-packages/P-E/sample/OUCL-PE-Forge-Smoke-1.0.0.mrpack');
  const [index, ...overrides] = await readVerifiedArchiveEntries({ file: sample, sha256: FIXED_PACK_SHA256, size: FIXED_PACK_SIZE }, () => true, 4096);
  const [updated, ...copies] = await readVerifiedArchiveEntries({ file, sha256: proof.sha256, size: proof.size }, () => true, 4096);
  assert.deepEqual(copies, overrides);
  assert.equal(index?.name, 'modrinth.index.json');
  assert.equal(updated?.name, index.name);
  const original: unknown = JSON.parse(index.body.toString('utf8'));
  assert.ok(original && typeof original === 'object');
  assert.deepEqual(JSON.parse(updated.body.toString('utf8')), {
    ...original, versionId: 'pe-forge-1.0.0-test-47.4.32', dependencies: { minecraft: '1.20.1', forge: '47.4.32' },
  });
});

test('the Forge test pack rejects loader versions outside the Minecraft 1.20.1 series', async () => {
  for (const version of ['21.1.265', '47.4.32/other', 'latest']) {
    await assert.rejects(prepareCurrentForgeSample(version), /Invalid Forge/);
  }
});
