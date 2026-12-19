import path from 'node:path';
import { FIXED_PACK_SHA256, FIXED_PACK_SIZE } from '../../src/core/packs/fixed-preview.js';
import { readVerifiedArchiveEntries } from '../../src/services/install/native-archive.js';
import { exactObject } from '../../src/shared/contracts/handshake.js';
import { modZip } from './mod-zip.js';

/** Build a separate test pack from the pinned P-E sample. The caller selects Forge from the official 1.20.1 catalog. */
export async function prepareCurrentForgeSample(loaderVersion: string): Promise<Buffer> {
  if (!/^47\.\d+\.\d+$/.test(loaderVersion) || loaderVersion.length > 128) throw new Error('Invalid Forge 1.20.1 version');
  const file = path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd(), 'docs/work-packages/P-E/sample/OUCL-PE-Forge-Smoke-1.0.0.mrpack');
  const entries = await readVerifiedArchiveEntries({ file, size: FIXED_PACK_SIZE, sha256: FIXED_PACK_SHA256 }, () => true, 4096);
  const index = entries.find(entry => entry.name === 'modrinth.index.json');
  if (!index) throw new Error('Missing P-E index');
  const manifest: unknown = JSON.parse(index.body.toString('utf8'));
  if (!exactObject(manifest, ['formatVersion', 'game', 'versionId', 'name', 'summary', 'files', 'dependencies'])
    || manifest.versionId !== 'pe-forge-1.0.0' || !exactObject(manifest.dependencies, ['minecraft', 'forge'])
    || manifest.dependencies.minecraft !== '1.20.1') throw new Error('Unexpected P-E sample');
  manifest.versionId += '-test-' + loaderVersion;
  manifest.dependencies.forge = loaderVersion;
  index.body = Buffer.from(JSON.stringify(manifest));
  return modZip(entries.map(({ name, body }) => [name, body]));
}
