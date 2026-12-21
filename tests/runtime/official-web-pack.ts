import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { FIXED_CONFIG_SHA256, FIXED_PACK_SHA256 } from '../../src/core/packs/fixed-preview.js';
import { InstallMetadataService } from '../../src/services/catalog/install-metadata.js';
import { OfficialMetadataReader } from '../../src/services/catalog/transport.js';
import { ensureChildDirectory } from '../../src/services/install/instance-files.js';
import { InstallerService } from '../../src/services/install/installer.js';
import type { AttachedPackFiles } from '../../src/services/install/installer.js';
import { isOfficialLoaderMetadataUrl, LoaderMetadataClient } from '../../src/services/loaders/metadata.js';
import { hasCode, readRegular } from '../../src/services/storage/files.js';
import { WebImports } from '../../src/services/web/imports.js';
import { webPackImports } from '../../src/services/web/pack-imports.js';
import { ModArchiveReader } from '../../src/services/workers/mod-archive-reader.js';
import { preferredLoaderVersion } from '../../src/shared/contracts/loader-targets.js';
import { prepareCurrentForgeSample } from '../fixtures/current-forge-sample.js';
import { confirmWebPack } from '../fixtures/web-pack-download.js';
import { installationFixture } from '../helpers/installation.js';

const entry = new URL('../../src/services/workers/entry.js', import.meta.url);
const unexpected = async (): Promise<never> => { throw new Error('Unexpected game installation or task lookup'); };
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Verify Modrinth and file publication with simulated browser events and install receipt. Never execute the JAR. */
export async function verifyOfficialWebPack(t: TestContext, bytes: Buffer, forgeVersion: string): Promise<void> {
  const rootId = randomUUID();
  const f = await installationFixture(t, entry, rootId, 'web-pack-upstream-');
  const game = path.join(f.games, 'roots', rootId, '.minecraft', 'versions', randomUUID());
  await mkdir(game, { recursive: true });
  const metadata = new InstallMetadataService({ resolve: unexpected, installRequirements: unexpected }, { read: unexpected });
  const installer = new InstallerService(f.storage, entry, metadata);
  f.cleanup.defer(() => installer.close());
  let files: AttachedPackFiles | undefined;
  let evidence: string | undefined;
  const imports = new WebImports(webPackImports(f.storage, {
    task: unexpected,
    async transferResource(spec, id, options) {
      assert.equal(spec.url, 'https://cdn.modrinth.com/data/uXXizFIs/versions/DG5Fn9Sz/ferritecore-6.0.1-forge.jar');
      assert.equal(spec.anchor.kind, 'modrinth-version');
      evidence = spec.anchor.digest;
      return installer.transferResource(spec, id, options);
    },
    async createFromPack(_request, input, attached, beforeAccept) {
      assert.equal(input.isolation, 'on');
      assert.equal(input.rootId, rootId);
      assert.equal(input.mcVersionId, '1.20.1');
      assert.deepEqual(input.loader, { kind: 'forge', version: forgeVersion });
      assert.ok(beforeAccept);
      beforeAccept(await f.storage.readInstallation());
      files = attached;
      return { taskId: randomUUID() };
    },
  }, fetch, () => true));
  const web = await confirmWebPack(f.base, bytes, imports, f.cleanup);
  assert.ok((await web.install()).ok);
  assert.ok(files?.stage);
  await web.manager.close();
  await assert.rejects(readFile(web.file), { code: 'ENOENT' });
  const signal = new AbortController().signal;
  await files.stage(signal);
  assert.deepEqual(await readdir(game), []);
  await files.publish(game, signal);
  await installer.close();
  assert.deepEqual((await readdir(game)).sort(), ['config', 'mods']);
  const config = await readFile(path.join(game, 'config', 'oucl-pe-smoke.properties'));
  assert.equal(sha256(config), FIXED_CONFIG_SHA256);
  const jar = path.join(game, 'mods', 'ferritecore-6.0.1-forge.jar');
  const info = await lstat(jar);
  assert.ok(info.isFile() && info.nlink === 1 && info.size === 123034);
  const checked = await new ModArchiveReader(entry).read(jar);
  assert.ok(checked.archives[0]?.declarations.some(item => item.format === 'forge'
    && item.mods.some(mod => mod.id === 'ferritecore')));
  t.diagnostic(JSON.stringify({ forgeVersion, packSha256: sha256(bytes), versionFilesSha256: evidence,
    jarSha256: checked.sha256, configSha256: sha256(config) }));
}

// This network check is invoked explicitly. It stays out of the offline test suite.
test('the confirmed Forge sample publishes the official FerriteCore JAR and client configuration', { timeout: 120000 }, async t => {
  const bytes = await readFile(path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd(),
    'docs/work-packages/P-E/sample/OUCL-PE-Forge-Smoke-1.0.0.mrpack'));
  assert.equal(sha256(bytes), FIXED_PACK_SHA256);
  await verifyOfficialWebPack(t, bytes, '47.4.28');
});

test('a separate pack using the preferred official Forge release publishes the same files', { timeout: 180000 }, async t => {
  const client = new LoaderMetadataClient(new OfficialMetadataReader(fetch, isOfficialLoaderMetadataUrl));
  const catalog = await client.catalog('forge', '1.20.1');
  const loaderVersion = preferredLoaderVersion('forge', '1.20.1', catalog.items);
  assert.ok(loaderVersion, 'No stable Forge version in the official catalog');
  const bytes = await prepareCurrentForgeSample(loaderVersion);
  await verifyOfficialWebPack(t, bytes, loaderVersion);
  const directory = await ensureChildDirectory(process.cwd(), 'release', 'smoke', 'standard');
  const filename = 'OUCL-PE-Forge-Smoke-test-' + loaderVersion + '.mrpack';
  const file = path.join(directory, filename);
  try { await writeFile(file, bytes, { flag: 'wx' }); }
  catch (error) { if (!hasCode(error, 'EEXIST')) throw error; }
  assert.deepEqual(await readRegular(file, bytes.length), bytes, 'Different contents at the sample destination');
  t.diagnostic(JSON.stringify({ catalogSha256: catalog.evidence.sha256, filename }));
});
