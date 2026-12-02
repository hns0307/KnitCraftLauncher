import assert from 'node:assert/strict';
import test from 'node:test';
import { fixedPackPreview } from '../src/core/packs/fixed-preview.js';
import { FixedPackPlugin } from '../src/main/fixed-pack-plugin.js';
import { FixedPackCoordinator } from '../src/services/packs/coordinator.js';
import { PACK_CAPABILITY, PACK_CHANNEL } from '../src/shared/contracts/packs.js';

const REQUEST_ID = '00000000-0000-4000-8000-000000000001';
const TRACE_ID = '00000000-0000-4000-8000-000000000002';
const request = {
  senderId: 1,
  traceId: TRACE_ID,
  input: { contractVersion: 1, requestId: REQUEST_ID, payload: {} },
  trusted: () => true,
  choose: async (): Promise<string | undefined> => undefined,
};

type Register = ConstructorParameters<typeof FixedPackPlugin>[1];
type Handler = Parameters<Register>[1];

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(createCoordinator: ConstructorParameters<typeof FixedPackPlugin>[0]) {
  const handlers = new Map<string, Handler>();
  const plugin = new FixedPackPlugin(createCoordinator, (channel, handler) => {
    if (handlers.has(channel)) throw new Error('DUPLICATE_HANDLER');
    handlers.set(channel, handler);
    return () => { handlers.delete(channel); };
  });
  const handler = (): Handler => {
    const registered = handlers.get(PACK_CHANNEL);
    assert.ok(registered);
    return registered;
  };
  return { plugin, handlers, handler };
}

test('activation registers the existing IPC and publishes capability only on success', async () => {
  const inactive = fixture(() => undefined);
  assert.equal(inactive.plugin.activate(), false);
  assert.deepEqual(inactive.plugin.capabilities, []);
  assert.equal(inactive.handlers.size, 0);

  const failed = new FixedPackPlugin(
    () => new FixedPackCoordinator(async () => fixedPackPreview(889)),
    () => { throw new Error('DUPLICATE_HANDLER'); },
  );
  assert.throws(() => failed.activate(), /DUPLICATE_HANDLER/);
  assert.deepEqual(failed.capabilities, []);

  const { plugin, handlers, handler } = fixture(() => new FixedPackCoordinator(async () => fixedPackPreview(889)));
  assert.deepEqual(plugin.capabilities, []);
  assert.equal(plugin.activate(), true);
  assert.equal(plugin.activate(), true);
  assert.deepEqual(plugin.capabilities, [PACK_CAPABILITY]);
  assert.equal(handlers.size, 1);
  const active = handler();
  assert.deepEqual(await active({ ...request, choose: async () => 'fixture.mrpack' }),
    { contractVersion: 1, requestId: REQUEST_ID, ok: true, data: { state: 'preview', preview: fixedPackPreview(889) } });
  await plugin.deactivate();
  assert.deepEqual(plugin.capabilities, []);
  assert.equal(handlers.size, 0);
  assert.equal(plugin.activate(), true);
  const stale = await active({ ...request, choose: async () => assert.fail('stale handler opened chooser') });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, 'UNAVAILABLE');
  await plugin.deactivate();
});

test('deactivation discards a late chooser result and blocks reactivation until it returns', async () => {
  const { plugin, handlers, handler } = fixture(() => new FixedPackCoordinator(async () => assert.fail('late selection reached the reader')));
  const choice = deferred<string | undefined>();
  assert.equal(plugin.activate(), true);
  const reply = handler()({ ...request, choose: () => choice.promise });
  const draining = plugin.deactivate();
  assert.equal(plugin.deactivate(), draining);
  assert.deepEqual(plugin.capabilities, []);
  assert.equal(handlers.size, 0);
  assert.equal(plugin.activate(), false);
  choice.resolve('late.mrpack');
  const result = await reply;
  assert.equal(result.ok, false);
  await draining;
  assert.equal(plugin.activate(), true);
  await plugin.deactivate();
});

test('deactivation aborts an active reader and waits for worker exit', async () => {
  const started = deferred<AbortSignal>();
  const exited = deferred<void>();
  const { plugin, handler } = fixture(() => new FixedPackCoordinator(async (_file, signal) => {
    started.resolve(signal);
    await exited.promise;
    throw new Error('CANCELLED');
  }));
  assert.equal(plugin.activate(), true);
  const reply = handler()({ ...request, choose: async () => 'fixture.mrpack' });
  const signal = await started.promise;
  const draining = plugin.deactivate();
  assert.equal(signal.aborted, true);
  assert.equal(plugin.activate(), false);
  exited.resolve();
  const result = await reply;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, 'CANCELLED');
  await draining;
  assert.equal(plugin.activate(), true);
  await plugin.deactivate();
});
