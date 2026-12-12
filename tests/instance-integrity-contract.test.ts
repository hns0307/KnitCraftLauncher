import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IntegrityAdapter } from '../src/ipc/instance-integrity.js';
import { createPluginBridges } from '../src/ipc/plugin-bridges.js';
import type { PreloadTransport } from '../src/ipc/plugin-bridges.js';
import manifest from '../src/plugins/installer/manifest.js';
import entry from '../src/plugins/installer/preload.js';
import { InstanceContractError } from '../src/shared/contracts/instances.js';
import { FINDING_LIMIT, INTEGRITY_CAPABILITY, INTEGRITY_CHANNEL, INTEGRITY_TIMEOUT_MS,
  isIntegrityQuery, isIntegrityReport, isIntegrityResult } from '../src/shared/contracts/instance-integrity.js';
import type { IntegrityBridge, IntegrityCode, IntegrityQuery, IntegrityReport, IntegrityResult } from '../src/shared/contracts/instance-integrity.js';

const rootId = randomUUID(), instanceId = randomUUID(), trace = randomUUID();
const payload: IntegrityQuery = { rootId, instanceId, expectedRevision: 7 };
const request = { contractVersion: 1 as const, requestId: randomUUID(), payload };
const finding = { area: 'version' as const, artifactId: 'sha1-' + 'a'.repeat(40), status: 'missing' as const, ordinal: 3 };
const report: IntegrityReport = { rootId, instanceId, revision: 7, checked: 6, missing: 1, corrupt: 0, unknown: 0, findings: [finding] };
const trusted = () => true;
const waitForTurn = () => new Promise<void>(resolve => setImmediate(resolve));

function pendingReport() {
  let resolve!: (report: IntegrityReport) => void;
  const promise = new Promise<IntegrityReport>(accept => { resolve = accept; });
  return { resolve, promise };
}

function bridge(invoke: PreloadTransport['invoke']) {
  return createPluginBridges([{ manifest, entry }], { invoke,
    on() { throw new Error('Unexpected subscription'); }, removeListener() { throw new Error('Unexpected event'); },
  }) as IntegrityBridge;
}

function error(result: IntegrityResult, expected: IntegrityCode) {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, expected);
}

test('installer exposes one read-only vanilla query and projects strictly correlated reports', async () => {
  assert.ok(manifest.capabilities?.includes(INTEGRITY_CAPABILITY));
  const adapter = new IntegrityAdapter(async query => { assert.deepEqual(query, payload); return report; });
  let calls = 0;
  const client = bridge(async (channel, input) => {
    calls++;
    assert.equal(channel, INTEGRITY_CHANNEL);
    return adapter.handle(input, trusted, 1, trace);
  });
  const reply = await client.checkInstanceIntegrity({ ...payload, rootId: rootId.toUpperCase() });
  assert.ok(reply.ok);
  assert.deepEqual(reply.data, report);
  assert.equal(isIntegrityResult(reply, { ...request, requestId: reply.requestId }), true);
  assert.equal(isIntegrityResult(reply, request), false);
  error(await client.checkInstanceIntegrity({ ...payload, expectedRevision: 0 }), 'INVALID_ARGUMENT');
  assert.equal(calls, 1);
  error(await bridge(async () => reply).checkInstanceIntegrity(payload), 'UNAVAILABLE');
  error(await bridge(async () => { throw new Error('private path'); }).checkInstanceIntegrity(payload), 'UNAVAILABLE');
  await adapter.close();
});

test('sender and exact request validation run before the scanner, raw errors and extra output never leave the adapter', async () => {
  let calls = 0;
  const adapter = new IntegrityAdapter(async () => { calls++; return { ...report, path: 'secret' }; });
  for (const query of [null, [], { ...payload, path: 'private' }, { ...payload, repair: true }, { ...payload, instanceId: '../other' },
    { ...payload, rootId: 'invalid' }, { ...payload, expectedRevision: 1.5 }]) {
    assert.equal(isIntegrityQuery(query), false);
    error(await adapter.handle({ ...request, payload: query }, trusted, 1, trace), 'INVALID_ARGUMENT');
  }
  error(await adapter.handle({ ...request, contractVersion: 2 }, trusted, 1, trace), 'UNSUPPORTED_CONTRACT');
  error(await adapter.handle(request, () => false, 1, trace), 'INVALID_SENDER');
  assert.equal(calls, 0);
  error(await adapter.handle(request, trusted, 1, trace), 'UNAVAILABLE');
  assert.equal(calls, 1);
  const broken = new IntegrityAdapter(async () => { throw new Error('secret'); });
  const failure = await broken.handle(request, trusted, 1, trace);
  error(failure, 'UNAVAILABLE');
  assert.equal(JSON.stringify(failure).includes('secret'), false);
  const stale = new IntegrityAdapter(async () => { throw new InstanceContractError('REVISION_CONFLICT'); });
  error(await stale.handle(request, trusted, 1, trace), 'REVISION_CONFLICT');
});

test('reports bind root, instance and revision, cap samples, reject inconsistent counts, ordinals and any paths', () => {
  for (const change of [{ rootId: randomUUID() }, { instanceId: randomUUID() }, { revision: 8 }, { checked: 0 }, { checked: 300004 },
    { unknown: 1 }, { missing: -1 }, { missing: 2 }, { corrupt: 0.1 }, { path: 'private' },
    { findings: [{ ...finding, path: 'private' }] }, { findings: [{ ...finding, artifactId: 'private' }] },
    { findings: [{ ...finding, area: 'manifest' }] }, { findings: [{ ...finding, status: 'other' }] },
    { findings: [{ ...finding, ordinal: 7 }] }, { findings: [{ ...finding, status: 'unknown' }] },
    { findings: [finding, finding], missing: 2 }]) assert.equal(isIntegrityReport({ ...report, ...change }, payload), false);
  const sample = Array.from({ length: FINDING_LIMIT }, (_, index) => ({ ...finding, ordinal: index + 1 }));
  const capped = { ...report, checked: 125, missing: 105, findings: sample };
  assert.equal(isIntegrityReport(capped, payload), true);
  assert.equal(isIntegrityReport({ ...capped, findings: [...sample, { ...finding, ordinal: 101 }] }, payload), false);
});

test('revocation and shutdown cancel only the owner and join active work before reusing a slot', async () => {
  const deferred = pendingReport();
  let signal: AbortSignal | undefined;
  const adapter = new IntegrityAdapter(async (_, current) => { signal = current; return deferred.promise; });
  const pending = adapter.handle(request, trusted, 7, trace);
  await waitForTurn();
  error(await adapter.handle(request, trusted, 8, trace), 'INSTANCE_BUSY');
  adapter.removeSender(8);
  assert.equal(signal?.aborted, false);
  adapter.removeSender(7);
  assert.equal(signal?.aborted, true);
  let joined = false;
  const closing = adapter.close().then(() => { joined = true; });
  await waitForTurn();
  assert.equal(joined, false);
  deferred.resolve(report);
  error(await pending, 'INVALID_SENDER');
  await closing;
  error(await adapter.handle(request, trusted, 7, trace), 'INVALID_SENDER');
});

test('a stalled inspection times out, signals cancellation and keeps the single slot until settled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deferred = pendingReport();
  let signal: AbortSignal | undefined;
  const adapter = new IntegrityAdapter(async (_, current) => { signal = current; return deferred.promise; });
  const pending = adapter.handle(request, trusted, 3, trace);
  await waitForTurn();
  t.mock.timers.tick(INTEGRITY_TIMEOUT_MS);
  error(await pending, 'TIMEOUT');
  assert.equal(signal?.aborted, true);
  error(await adapter.handle(request, trusted, 3, trace), 'INSTANCE_BUSY');
  deferred.resolve(report);
  await waitForTurn();
  assert.equal((await adapter.handle(request, trusted, 3, trace)).ok, true);
  const waiting = bridge(async () => new Promise(() => {})).checkInstanceIntegrity(payload);
  t.mock.timers.tick(INTEGRITY_TIMEOUT_MS);
  error(await waiting, 'TIMEOUT');
});
