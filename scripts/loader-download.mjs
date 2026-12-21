import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { verifyArtifact } from '../.test-build/src/core/download/integrity.js';
import { HttpTransfer } from '../.test-build/src/services/download/http.js';
import { sourceKey } from '../.test-build/src/services/objects/provenance.js';
import { digestFile } from '../.test-build/src/services/workers/hash-session.js';

const MAX_BYTES = 64 * 1024 ** 2;

/** Fetch one upstream-pinned artifact into a fresh, disposable file. Never publish it to a game root. */
export async function verifyLoaderArtifact(spec, file) {
  const key = sourceKey(spec.expected, spec.anchor);
  if (spec.expected.size < 1 || spec.expected.size > MAX_BYTES) throw new Error('INVALID_ARTIFACT_SIZE');
  await writeFile(file, '', { flag: 'wx', mode: 0o600 });
  await new HttpTransfer().run(file, { ...spec, key, stagingId: randomUUID(), revision: 1, bytesDone: 0, state: 'partial' },
    async () => {}, { signal: AbortSignal.timeout(90000) });
  const observed = await digestFile(file, MAX_BYTES, () => {});
  const result = verifyArtifact(spec.expected, observed);
  if (!result.ok) throw new Error(result.code);
  return { url: spec.url, ...observed };
}
