import { lstat, readlink } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { PlannedArtifact } from '../../core/install/plan.js';
import type { GameLayout } from '../../core/path/layout.js';
import { FINDING_LIMIT, INTEGRITY_CHECK_LIMIT } from '../../shared/contracts/instance-integrity.js';
import type { IntegrityReport, IntegrityStatus, IntegrityTarget } from '../../shared/contracts/instance-integrity.js';
import { InstanceContractError } from '../../shared/contracts/instances.js';
import type { PreparedInstallMetadata } from '../catalog/install-metadata.js';
import { sourceKey } from '../objects/provenance.js';
import { readObjectProof, storedObjectFile } from '../objects/store.js';
import type { ObjectRef } from '../objects/store.js';
import { guardDirectory, hasCode, readRegular } from '../storage/files.js';
import type { InstanceRecord } from '../storage/instance-records.js';
import type { RecordEnvelope } from '../storage/records.js';
import type { HashPool } from '../workers/hash-pool.js';
import { versionDocuments, viewTarget } from './instance-files.js';
import { artifactSpec } from './metadata-object.js';

type Hashes = Pick<HashPool, 'hash'>;
type Check = IntegrityStatus | 'ok';
type Area = 'assets' | 'libraries';

/** Observe the exact selected object/copy. A link is never submitted to the hash worker. */
async function measure(file: string, artifact: PlannedArtifact, object: ObjectRef, hashes: Hashes, signal: AbortSignal): Promise<Check> {
  const before = await lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) return 'unknown';
  if (before.size !== artifact.size) return 'corrupt';
  const measured = await hashes.hash(file, { maximumBytes: artifact.size, signal });
  const after = await lstat(file);
  if (after.ino !== before.ino || after.dev !== before.dev || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
    || after.size !== before.size || !after.isFile() || after.nlink !== 1) return 'unknown';
  return measured.size === artifact.size && measured.sha1 === artifact.sha1 && measured.sha256 === object.digest ? 'ok' : 'corrupt';
}

async function inspectObject(store: string, artifact: PlannedArtifact, object: ObjectRef | undefined,
  hashes: Hashes, signal: AbortSignal): Promise<Check> {
  if (!object || object.size !== artifact.size || !artifact.proofs.length) return 'unknown';
  const file = storedObjectFile(store, object.digest);
  await guardDirectory(path.dirname(file));
  const measured = await measure(file, artifact, object, hashes, signal);
  if (measured !== 'ok') return measured;
  // Several official descriptors may refer to the same bytes. Verify every independently adopted proof.
  for (const [index, proof] of artifact.proofs.entries()) {
    signal.throwIfAborted();
    const { expected, anchor } = artifactSpec(artifact, proof);
    const key = sourceKey(expected, anchor);
    if ((index === 0 && key !== object.sourceKey) || !await readObjectProof(store, object.digest, key)) return 'unknown';
  }
  return 'ok';
}

async function inspectDocument(file: string, expected: unknown): Promise<Check> {
  await guardDirectory(path.dirname(file));
  const entry = await lstat(file);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1) return 'unknown';
  const bytes = await readRegular(file);
  if (!bytes) return 'missing';
  try {
    return isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), JSON.parse(JSON.stringify(expected))) ? 'ok' : 'corrupt';
  } catch { return 'corrupt'; }
}

// Published links have absolute targets. Do not collapse ".." across an untrusted intermediate link.
async function matchesLink(file: string, expected: string): Promise<boolean> {
  const target = await readlink(file);
  return path.isAbsolute(target) && !target.split(/[\\/]/).includes('..') && path.relative(target, expected) === '';
}

/** Resolve only the managed directory junction or an ordinary directory. Never visit an unrecognized link. */
async function projection(layout: GameLayout, area: Area): Promise<string> {
  const game = await guardDirectory(layout.gameRoot);
  const file = path.join(game, area);
  if (!(await lstat(file)).isSymbolicLink()) return guardDirectory(file);
  const expected = path.join(await guardDirectory(layout.storeDirectory), 'views', layout.rootId, area);
  if (!await matchesLink(file, expected)) throw new InstanceContractError('NEEDS_RECOVERY');
  return guardDirectory(expected);
}

function inaccessible(error: unknown): IntegrityStatus {
  return hasCode(error, 'ENOENT') ? 'missing' : 'unknown';
}

/** Reads only a reconstructed vanilla plan, the exact registered receipts and the derived descriptors.
 * A shared object and its projections are different observations. A correct symlink is checked by target,
 * while the referent's bytes and provenance are measured once in the shared-object pass.
 */
export async function inspectVanillaFiles(record: RecordEnvelope<InstanceRecord>, prepared: PreparedInstallMetadata,
  layout: GameLayout, hashes: Hashes, signal: AbortSignal): Promise<IntegrityReport> {
  const { rootId, instanceId } = record.data.summary;
  const { artifacts, views } = prepared.plan;
  const objects = record.data.objects ?? {};
  const receipts = new Map(record.data.receipts?.map(item => [`${item.area}:${item.path}`, item]));
  const plan = new Map(artifacts.map(item => [item.artifactId, item]));
  if (artifacts.length + views.length + 3 > INTEGRITY_CHECK_LIMIT) throw new InstanceContractError('NEEDS_RECOVERY');
  const report: IntegrityReport = { rootId, instanceId, revision: record.revision, checked: 0, missing: 0, corrupt: 0, unknown: 0, findings: [] };
  async function check(target: IntegrityTarget, inspect: () => Promise<Check>) {
    signal.throwIfAborted();
    const status = await inspect().catch(inaccessible);
    signal.throwIfAborted();
    report.checked++;
    if (status === 'ok') return;
    report[status]++;
    if (report.findings.length < FINDING_LIMIT) report.findings.push({ ...target, ordinal: report.checked, status });
  }

  await check({ area: 'manifest' }, async () => {
    if (receipts.size !== views.length || Object.keys(objects).length !== artifacts.length) return 'unknown';
    return inspectDocument(layout.instanceJson, record);
  });
  for (const document of versionDocuments(layout, prepared)) {
    await check({ area: document.area }, () => inspectDocument(document.file, document.data));
  }
  for (const artifact of artifacts) {
    await check({ area: 'object', artifactId: artifact.artifactId },
      () => inspectObject(layout.storeDirectory, artifact, objects[artifact.artifactId], hashes, signal));
  }

  const directories = { layout, assets: '', libraries: '' };
  const blocked = new Map<Area, IntegrityStatus>();
  for (const area of ['assets', 'libraries'] as const) {
    signal.throwIfAborted();
    try { directories[area] = await projection(layout, area); }
    catch (error) { blocked.set(area, inaccessible(error)); }
  }
  for (const view of views) {
    await check({ area: view.area, artifactId: view.artifactId }, async () => {
      const receipt = receipts.get(`${view.area}:${view.path}`);
      const artifact = plan.get(view.artifactId);
      const object = objects[view.artifactId];
      if (receipt?.artifactId !== view.artifactId || !artifact || !object || object.size !== artifact.size) return 'unknown';
      if (view.area === 'assets' || view.area === 'libraries') {
        const failure = blocked.get(view.area);
        if (failure) return failure;
      }
      const target = viewTarget(directories, view);
      const file = path.join(target.directory, target.relative);
      await guardDirectory(path.dirname(file));
      if (receipt.mode === 'copy') return measure(file, artifact, object, hashes, signal);
      if (!(await lstat(file)).isSymbolicLink()) return 'unknown';
      const expected = storedObjectFile(await guardDirectory(layout.storeDirectory), object.digest);
      return await matchesLink(file, expected) ? 'ok' : 'unknown';
    });
  }
  return report;
}
