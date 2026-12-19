import type { LoaderKind } from '../../src/shared/contracts/loaders.js';
import { LOADER_INSTALL_TARGETS } from '../../src/shared/contracts/loader-targets.js';
import type { DownloadSpec } from '../../src/services/download/types.js';
import type { ModArchiveScan } from '../../src/services/mods/archive.js';
import { ModrinthModClient } from '../../src/services/mods/modrinth.js';

/** Use the same approved FerriteCore files for read-only preflight and Windows test instances. */
export async function resolveTestMod(kind: LoaderKind, client = new ModrinthModClient()) {
  const versionId = kind === 'forge' ? 'DG5Fn9Sz' : kind === 'neoforge' ? 'x7kQWVju' : 'unerR5MN';
  const platform = await client.version(versionId);
  if (platform.projectId !== 'uXXizFIs' || !platform.gameVersions.includes(LOADER_INSTALL_TARGETS[kind].minecraftVersion)
    || !platform.loaders.includes(kind) || platform.dependencies.some(item => item.type === 'required')) {
    throw new Error('TEST_MOD_METADATA_CHANGED');
  }
  const selected = platform.files.find(item => item.primary);
  if (!selected || platform.files.length !== 1) throw new Error('AMBIGUOUS_TEST_MOD');
  const spec: DownloadSpec = { url: selected.url,
    expected: { algorithm: 'sha1', digest: selected.sha1, size: selected.size, provenanceId: `modrinth:${platform.projectId}:${platform.versionId}:${selected.sha1}` },
    anchor: { kind: 'modrinth-version', algorithm: 'sha256', digest: platform.evidence.sha256 } };
  const verify = (scan: ModArchiveScan): void => {
    if (scan.sha1 !== selected.sha1 || scan.sha512 !== selected.sha512 || scan.size !== selected.size
      || !scan.archives[0]?.declarations.some(item => (item.format === kind || kind === 'quilt' && item.format === 'fabric')
        && item.mods.some(mod => mod.id === 'ferritecore'))) throw new Error('TEST_MOD_DECLARATION_MISMATCH');
  };
  return { platform, selected, spec, verify };
}
