import assert from 'node:assert/strict';
import path from 'node:path';
import { loaderLanguageCandidates } from '../.test-build/src/core/loaders/languages.js';
import { checkLocalMods } from '../.test-build/src/core/mods/check.js';
import { checkPlatformMods } from '../.test-build/src/core/mods/platform.js';
import { plannedModFacts, platformFacts } from '../.test-build/src/services/mods/facts.js';
import { quiltFabricVersion } from '../.test-build/src/services/mods/languages.js';
import { ModrinthModClient } from '../.test-build/src/services/mods/modrinth.js';
import { ModArchiveReader } from '../.test-build/src/services/workers/mod-archive-reader.js';
import { LOADER_INSTALL_TARGETS } from '../.test-build/src/shared/contracts/loader-targets.js';
import { resolveTestMod } from '../.test-build/tests/runtime/official-loader-mod.js';
import { verifyLoaderArtifact } from './loader-download.mjs';

/** Derive compatibility from checked loader libraries and real JAR declarations. No Java is run. */
export async function verifyLoaderMod({ kind, minecraftVersion, loaderVersion, directory, libraries }) {
  const scanner = new ModArchiveReader(path.resolve('dist/workers/entry.cjs'));
  const target = LOADER_INSTALL_TARGETS[kind];
  assert.equal(minecraftVersion, target.minecraftVersion);
  const runtimeId = { fabric: 'fabricloader', quilt: 'quilt_loader', forge: 'forge', neoforge: 'neoforge' }[kind];
  const versions = { minecraft: minecraftVersion, java: String(target.javaMajor), [runtimeId]: loaderVersion };
  const languageVersions = {};
  if (kind === 'quilt') {
    const quilt = libraries.find(lib => lib.path === `org/quiltmc/quilt-loader/${loaderVersion}/quilt-loader-${loaderVersion}.jar`);
    assert.ok(quilt?.file);
    const scan = await scanner.read(quilt.file);
    assert.equal(scan.sha1, quilt.spec.expected.digest);
    versions.fabricloader = quiltFabricVersion(scan, loaderVersion);
    assert.ok(versions.fabricloader, 'QUILT_FABRIC_VERSION_MISSING');
  } else if (kind === 'forge' || kind === 'neoforge') {
    for (const candidate of loaderLanguageCandidates(kind, minecraftVersion, loaderVersion, libraries.map(lib => lib.path))) {
      const library = libraries.find(lib => lib.path === candidate.path);
      const scan = await scanner.read(library.file);
      assert.equal(scan.sha1, library.sha1);
      assert.equal(scan.size, library.size);
      Object.assign(languageVersions, candidate.versions);
    }
    assert.ok(languageVersions.javafml, 'FML_VERSION_MISSING');
  }
  const environment = { loader: kind, versions, languageVersions };
  const client = new ModrinthModClient();
  const { platform, selected, spec, verify } = await resolveTestMod(kind, client);
  const file = path.join(directory, 'test-mod.jar');
  await verifyLoaderArtifact(spec, file);
  const scan = await scanner.read(file);
  verify(scan);
  const byHash = await client.byHashes([scan.sha512]);
  const source = byHash.get(scan.sha512);
  assert.equal(source?.projectId, platform.projectId);
  assert.equal(source.versionId, platform.versionId);
  const facts = [plannedModFacts(kind, selected.filename, scan)];
  const local = checkLocalMods(facts, environment);
  const combined = checkPlatformMods(local.state, platformFacts(facts), environment, byHash);
  assert.equal(combined.state, 'satisfied', [...local.issues, ...combined.issues].map(issue => issue.code).join(', '));
  const version = local.providers.find(item => item.id === 'ferritecore')?.version;
  assert.ok(version);
  return { projectId: platform.projectId, versionId: platform.versionId, version, sha256: scan.sha256,
    metadataSha256: platform.evidence.sha256, byHashSha256: source.evidence.sha256,
    environment, local: local.state, combined: combined.state };
}
