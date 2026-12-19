// Opt-in network check after pnpm check. Java tools run only with --processors. Never launch a game.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { CatalogService } from '../.test-build/src/services/catalog/service.js';
import { OfficialMetadataReader } from '../.test-build/src/services/catalog/transport.js';
import { InstallMetadataService } from '../.test-build/src/services/catalog/install-metadata.js';
import { LoaderMetadataClient, isOfficialLoaderMetadataUrl } from '../.test-build/src/services/loaders/metadata.js';
import { LoaderMavenResolver } from '../.test-build/src/services/loaders/maven.js';
import { LoaderInstallMetadataService } from '../.test-build/src/services/loaders/install-metadata.js';
import { InstallerArtifactResolver } from '../.test-build/src/services/loaders/installer-artifact.js';
import { assembleInstallerMetadata } from '../.test-build/src/services/loaders/installer-install-metadata.js';
import { parseStoredInstallerProfile } from '../.test-build/src/services/loaders/installer-compose.js';
import { planInstallerProcessors } from '../.test-build/src/services/loaders/processor-plan.js';
import { sourceKey } from '../.test-build/src/services/objects/provenance.js';
import { readRegular } from '../.test-build/src/services/storage/files.js';
import { InstallerArchiveExtractor } from '../.test-build/src/services/workers/installer-archive-extractor.js';
import { ProcessorManifestReader } from '../.test-build/src/services/workers/processor-manifest-reader.js';
import { LOADER_INSTALL_TARGETS, preferredLoaderVersion } from '../.test-build/src/shared/contracts/loader-targets.js';
import { verifyLoaderArtifact } from './loader-download.mjs';
import { verifyLoaderMod } from './loader-mod.mjs';
import { runLoaderProcessors } from './loader-processors.mjs';

const worker = path.resolve('dist/workers/entry.cjs');
const environment = { os: 'windows', arch: 'x64', osVersion: '10.0', features: {} };
const reader = new OfficialMetadataReader();
const catalog = new CatalogService(reader, { readCatalog: async () => undefined, writeCatalog: async () => {} });
const vanilla = new InstallMetadataService(catalog, reader);
const loaders = new LoaderMetadataClient(new OfficialMetadataReader(fetch, isOfficialLoaderMetadataUrl));

async function readDocument(directory, name) {
  const bytes = await readRegular(path.join(directory, name), 2 * 1024 ** 2);
  if (!bytes?.length) throw new Error('INVALID_INSTALLER_METADATA');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function prepareInstaller({ kind, minecraftVersion, loaderVersion, listing, directory }) {
  const base = await vanilla.prepare(minecraftVersion, environment);
  const artifact = await new InstallerArtifactResolver().resolve(kind, minecraftVersion, loaderVersion, listing);
  const installerFile = path.join(directory, 'installer.jar');
  const installer = await verifyLoaderArtifact(artifact.spec, installerFile);
  const destination = path.join(directory, 'installer');
  await mkdir(destination);
  const extractor = new InstallerArchiveExtractor(worker);
  try {
    await extractor.run(destination, { file: installerFile, sha256: installer.sha256, size: installer.size });
  } finally { await extractor.close(); }
  const object = { size: installer.size, digest: installer.sha256, sourceKey: sourceKey(artifact.spec.expected, artifact.spec.anchor) };
  const metadata = assembleInstallerMetadata(kind, minecraftVersion, loaderVersion, environment, base, listing, artifact, object,
    await readDocument(destination, 'install_profile.json'), await readDocument(destination, 'version.json'));
  const { profileBody, profileSha256, versionBody, versionSha256, libraries } = metadata.loader;
  const profile = parseStoredInstallerProfile(kind, minecraftVersion, loaderVersion, profileBody, profileSha256, versionBody, versionSha256);
  return { metadata, libraries, profile, evidence: { profileSha256, versionSha256, installer } };
}

async function prepareProfile({ kind, minecraftVersion, loaderVersion }) {
  const service = new LoaderInstallMetadataService(vanilla, loaders, new LoaderMavenResolver());
  const metadata = await service.prepare(kind, minecraftVersion, loaderVersion, environment);
  const { profileEvidence, libraries } = metadata.loader;
  return { metadata, libraries: libraries.libraries, evidence: { profileSha256: profileEvidence.sha256, profileUrl: profileEvidence.sourceUrl } };
}

async function processorPlan(profile, directory, libraries) {
  const manifests = new ProcessorManifestReader(worker);
  const mainClasses = {};
  for (const tool of new Set(profile.processors.map(item => item.tool))) {
    const { file, sha256, size } = libraries.find(item => item.coordinate === tool);
    mainClasses[tool] = await manifests.read({ file, sha256, size });
  }
  const plan = planInstallerProcessors(profile, { workspace: directory, installerFile: path.join(directory, 'installer.jar'),
    minecraftJar: path.join(directory, 'minecraft', 'client.jar'), mainClasses });
  return { mainClasses, plan };
}

async function verify(result, directory) {
  const { kind } = result;
  const { minecraftVersion, javaMajor } = LOADER_INSTALL_TARGETS[kind];
  result.stage = 'catalog';
  const listing = await loaders.catalog(kind, minecraftVersion);
  const loaderVersion = preferredLoaderVersion(kind, minecraftVersion, listing.items);
  if (!loaderVersion) throw new Error('NO_STABLE_LOADER');
  const selection = { kind, minecraftVersion, loaderVersion };
  Object.assign(result, selection, { javaMajor, catalog: listing.evidence, stage: 'metadata' });
  const prepare = kind === 'fabric' || kind === 'quilt' ? prepareProfile : prepareInstaller;
  const { metadata, libraries, profile, evidence } = await prepare({ ...selection, listing, directory });
  if (metadata.version.javaMajor !== javaMajor) throw new Error('JAVA_INCOMPATIBLE');
  Object.assign(result, evidence, { descriptorSha1: metadata.metadataSha1ByVersion[minecraftVersion], libraries: [] });
  if (libraries.reduce((sum, item) => sum + item.spec.expected.size, 0) > 256 * 1024 ** 2) throw new Error('LIBRARY_BUDGET_EXCEEDED');
  const verified = [];
  for (const [index, item] of libraries.entries()) {
    result.stage = `library-${index}`;
    const file = path.join(directory, `library-${index}.jar`);
    const observed = await verifyLoaderArtifact(item.spec, file);
    result.libraries.push(observed);
    verified.push({ ...(profile ? profile.libraries[index] : item), ...observed, file });
  }
  if (profile) {
    result.stage = 'processor-plan';
    const { mainClasses, plan } = await processorPlan(profile, directory, verified);
    result.processors = { mainClasses, plannedSteps: plan.commands.map(step => step.role) };
    if (process.argv.includes('--processors')) {
      result.stage = 'processor-execution';
      result.processors.execution = await runLoaderProcessors(metadata, verified, plan, worker);
    }
  }
  result.stage = 'mod';
  result.mod = await verifyLoaderMod({ ...selection, directory, libraries: verified });
  result.stage = 'artifacts-verified';
}

const results = [];
for (const kind of Object.keys(LOADER_INSTALL_TARGETS)) {
  const directory = await mkdtemp(path.resolve('.test-build/loader-check-'));
  const result = { kind };
  results.push(result);
  try {
    await verify(result, directory);
  } catch (error) {
    process.exitCode = 1;
    const code = error?.code ?? error?.message;
    result.error = typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'CHECK_FAILED';
  } finally { await rm(directory, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ checkedAt: new Date(), host: process.platform, node: process.version, results }, null, 2));
