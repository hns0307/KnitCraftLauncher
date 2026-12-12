import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { useLauncher } from '../src/ui/launcher-state.js';
import type { LauncherBridge } from '../src/shared/contracts/handshake.js';
import type { InstanceSummary, TaskSnapshot } from '../src/shared/contracts/instances.js';
import { instanceFailure } from '../src/shared/contracts/instances.js';
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const task = (n: number, revision = 1): TaskSnapshot => ({ taskId: id(n), kind: 'download', state: 'running', stage: 'downloading', revision, bytesDone: 0 });
let fixtureNumber = 0;
async function flush(): Promise<void> { for (let n = 0; n < 30; n++) await Promise.resolve(); }
async function complete(t: TestContext, pending: Promise<void>): Promise<void> {
  let done = false; void pending.then(() => { done = true; }, () => { done = true; });
  for (let n = 0; n < 100 && !done; n++) { t.mock.timers.tick(500); await flush(); }
  assert.equal(done, true, 'bounded renderer read did not settle'); await pending;
}
function hold() {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
}
function fixture(t: TestContext) {
  fixtureNumber++; t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000000000 + fixtureNumber * 1000000 });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window'); const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const bridge: Pick<LauncherBridge, 'listTasks' | 'getTask' | 'listInstances' | 'listInstancesV2'> = {
    listTasks: async query => ({ contractVersion: 1, requestId: id(99), ok: true,
      data: { items: !query.state || query.state === 'running' ? [task(useLauncher.getState().rootId === id(1) ? 10 : 20)] : [] } }),
    listInstances: async query => ({ contractVersion: 1, requestId: id(99), ok: true, data: { items: [{ instanceId: query.rootId,
      displayName: query.rootId, mcVersionId: '1.20.1', isolation: 'on', state: 'ready', revision: 1 }] } }),
    listInstancesV2: async () => ({ contractVersion: 2, requestId: id(99), ok: true, data: { items: [] } }),
    getTask: async taskId => ({ contractVersion: 1, requestId: id(99), ok: true, data: { snapshot: { ...task(10, 5), taskId } } }),
  };
  Object.defineProperty(globalThis, 'window', { value: { oucl: bridge }, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true });
  useLauncher.getState().setRoot(undefined); useLauncher.getState().setRoot(id(1));
  t.after(async () => {
    useLauncher.getState().setRoot(undefined);
    // A supplementary loader query may still be queued behind the two initial pages.
    t.mock.timers.tick(1000); await flush();
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  });
  return bridge;
}

test('renderer store exposes complete active and instance collections without losing selection', async t => {
  fixture(t); await complete(t, useLauncher.getState().refreshGame());
  const state = useLauncher.getState(); assert.equal(state.tasksComplete, true); assert.equal(state.instancesComplete, true);
  assert.equal(state.instanceId, id(1)); assert.equal(state.gameListBusy, false); assert.equal(state.tasks[0]?.taskId, id(10));
});

test('only explicit instance choices are saved and a selection stays with its game root', async t => {
  const bridge = fixture(t);
  const stored = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  } });
  const rootA = id(101), rootB = id(102), chosen = id(103);
  const list = bridge.listInstances;
  bridge.listInstances = async query => {
    const reply = await list(query);
    if (reply.ok && query.rootId === rootA) reply.data.items.push({ ...reply.data.items[0]!, instanceId: chosen });
    return reply;
  };
  const state = useLauncher.getState;
  state().setRoot(rootA);
  await complete(t, state().refreshGame());
  assert.equal(state().instanceId, rootA);
  assert.equal(stored.size, 0);
  state().selectInstance(chosen);
  assert.deepEqual([...stored.values()], [chosen]);

  state().setRoot(rootB);
  await complete(t, state().refreshGame());
  assert.equal(state().instanceId, rootB);
  state().setRoot(rootA);
  await complete(t, state().refreshGame());
  assert.equal(state().instanceId, chosen);
});
for (const terminal of ['cancelled', 'failed'] as const) {
  for (const newestFirst of [true, false]) {
    test('first ' + terminal + ' install yields to a ready retry, newest first = ' + newestFirst, async t => {
      const bridge = fixture(t);
      const state = useLauncher.getState;
      const previous: InstanceSummary = { instanceId: id(21), displayName: 'First world', mcVersionId: '1.20.1',
        state: terminal, isolation: 'on', revision: 3 };
      const next: InstanceSummary = { ...previous, instanceId: id(22), state: 'installing', revision: 1 };
      const items = [previous];
      bridge.listInstances = async () => ({ contractVersion: 1, requestId: id(99), ok: true, data: { items } });
      await complete(t, state().refreshGame());
      assert.equal(state().instanceId, previous.instanceId);
      if (newestFirst) items.unshift(next); else items.push(next);
      await complete(t, state().refreshGame());
      assert.equal(state().instanceId, previous.instanceId);
      items[items.indexOf(next)] = { ...next, state: 'ready', revision: 2 };
      await complete(t, state().refreshGame());
      assert.equal(state().instanceId, next.instanceId);
      assert.equal(state().instances.length, 2);
      assert.equal(state().instances.find(item => item.instanceId === previous.instanceId)?.state, terminal);
    });
  }
}

test('explicitly selecting the automatic choice pins it even if a same-name retry is ready', async t => {
  const bridge = fixture(t);
  const state = useLauncher.getState;
  state().setRoot(id(240));
  const previous: InstanceSummary = { instanceId: id(241), displayName: 'Test', mcVersionId: '1.20.1',
    state: 'installing', isolation: 'on', revision: 1 };
  let items = [previous];
  bridge.listInstances = async () => ({ contractVersion: 1, requestId: id(99), ok: true, data: { items } });
  await complete(t, state().refreshGame());
  state().selectInstance(previous.instanceId);
  const next = { ...previous, instanceId: id(242), state: 'ready' as const };
  items = [next, { ...previous, state: 'cancelled', revision: 2 }];
  await complete(t, state().refreshGame());
  assert.equal(state().instanceId, previous.instanceId);
  items = [next];
  await complete(t, state().refreshGame());
  assert.equal(state().instanceId, previous.instanceId);
  state().selectInstance(next.instanceId);
  assert.equal(state().instanceId, next.instanceId);
});

test('the first instance page is usable while task history and supplementary identities are pending', async t => {
  const bridge = fixture(t);
  const list = bridge.listTasks;
  const loader = bridge.listInstancesV2;
  const gate = hold();
  let waiting = false;
  bridge.listTasks = async query => { waiting = true; await gate.promise; return list(query); };
  bridge.listInstancesV2 = async rootId => { await gate.promise; return loader(rootId); };
  const state = useLauncher.getState;
  const pending = state().refreshGame();
  try {
    await flush(); t.mock.timers.tick(1000); await flush();
    assert.equal(waiting, true);
    assert.equal(state().instancesComplete, true);
    assert.equal(state().instanceId, id(1));
    assert.equal(state().instances[0]?.state, 'ready');
    assert.equal(state().tasksComplete, false);
    assert.equal(state().gameListBusy, true);
  } finally { gate.resolve(); await complete(t, pending); }
  assert.equal(state().tasksComplete, true);
  assert.equal(state().gameListBusy, false);
});

test('refreshes requested after an early instance page coalesce without losing an installation update', async t => {
  const bridge = fixture(t);
  const original = bridge.listInstances;
  const gate = hold();
  let calls = 0;
  bridge.listInstances = async query => {
    if (++calls === 1) return { contractVersion: 1, requestId: id(99), ok: true, data: { items: [] } };
    return original(query);
  };
  const history = bridge.listTasks;
  bridge.listTasks = async query => { await gate.promise; return history(query); };
  const state = useLauncher.getState;
  const first = state().refreshGame();
  await flush(); t.mock.timers.tick(500); await flush();
  assert.equal(state().instancesComplete, true);
  assert.equal(state().instances.length, 0);
  const retry = state().refreshGame();
  const another = state().refreshGame();
  gate.resolve();
  await complete(t, Promise.all([first, retry, another]).then(() => {}));
  assert.equal(calls, 2);
  assert.equal(state().instanceId, id(1));
});

test('the first task page is visible before a slow continuation completes', async t => {
  const bridge = fixture(t);
  const gate = hold();
  let waiting = false;
  bridge.listTasks = async query => {
    if (query.cursor) { waiting = true; await gate.promise; }
    return { contractVersion: 1, requestId: id(99), ok: true,
      data: query.cursor ? { items: [task(11)] } : { items: [task(10)], nextCursor: 'second' } };
  };
  const state = useLauncher.getState;
  const pending = state().refreshGame();
  try {
    for (let n = 0; n < 5; n++) { await flush(); t.mock.timers.tick(500); }
    assert.equal(waiting, true);
    assert.deepEqual(state().tasks.map(item => item.taskId), [id(10)]);
    assert.equal(state().historyComplete, false);
    assert.equal(state().tasksComplete, false);
  } finally { gate.resolve(); await complete(t, pending); }
  assert.deepEqual(state().tasks.map(item => item.taskId), [id(10), id(11)]);
  assert.equal(state().historyComplete, true);
});

test('root B can refresh while root A is in flight; late A cannot refill B', async t => {
  const bridge = fixture(t); const original = bridge.listTasks; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); let blocked = false;
  bridge.listTasks = async query => {
    if (useLauncher.getState().rootId === id(1) && !blocked) {
      blocked = true; await gate; return { contractVersion: 1, requestId: id(99), ok: true, data: { items: [task(10)] } };
    }
    return original(query);
  };
  const old = useLauncher.getState().refreshGame(); await flush(); t.mock.timers.tick(500); await flush(); assert.equal(blocked, true);
  useLauncher.getState().setRoot(id(2)); const next = useLauncher.getState().refreshGame(); await complete(t, next);
  release(); await complete(t, old);
  assert.equal(useLauncher.getState().rootId, id(2)); assert.equal(useLauncher.getState().instanceId, id(2));
  assert.equal(useLauncher.getState().tasks.some(value => value.taskId === id(10)), false);
});
test('A to B to A generation does not accept an old same-root response', async t => {
  const bridge = fixture(t); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const original = bridge.listTasks; let first = true;
  bridge.listTasks = async query => {
    if (first) { first = false; await gate; return { contractVersion: 1, requestId: id(99), ok: true, data: { items: [task(999)] } }; }
    return original(query);
  };
  const old = useLauncher.getState().refreshGame(); await flush(); t.mock.timers.tick(500); await flush();
  useLauncher.getState().setRoot(id(2)); useLauncher.getState().setRoot(id(1));
  await complete(t, useLauncher.getState().refreshGame()); release(); await complete(t, old);
  assert.equal(useLauncher.getState().tasks.some(value => value.taskId === id(999)), false);
});
test('original-task query is deduplicated and never treats a failed read as safe business retry', async t => {
  const bridge = fixture(t); let reads = 0;
  bridge.getTask = async () => { reads++; return instanceFailure<'tasks:get'>(id(99), 'TASK_NOT_FOUND', id(99)); };
  const first = useLauncher.getState().queryTask(id(10)); const duplicate = useLauncher.getState().queryTask(id(10));
  await complete(t, Promise.all([first, duplicate]).then(() => {}));
  assert.equal(reads, 1); assert.equal(useLauncher.getState().tasks.length, 0); assert.equal(useLauncher.getState().taskQueryErrors[id(10)], 'unavailable');
});
test('concurrent task confirmation cannot be overwritten by an older list snapshot', async t => {
  fixture(t); const listed = useLauncher.getState().refreshGame(); const queried = useLauncher.getState().queryTask(id(10));
  await complete(t, Promise.all([listed, queried]).then(() => {}));
  assert.equal(useLauncher.getState().tasks.find(value => value.taskId === id(10))?.revision, 5);
});


test('explicit history browsing is retained until a deliberate list refresh', async t => {
  const bridge = fixture(t); const original = bridge.listTasks;
  bridge.listTasks = async query => query.state ? original(query) : ({ contractVersion: 1, requestId: id(99), ok: true, data: {
    items: Array.from({ length: 100 }, (_, n) => ({ ...task(1000 + Number(query.cursor ?? 0) + n), state: 'completed' as const, stage: 'completed' as const })),
    nextCursor: query.cursor ? '200' : '100',
  } });
  await complete(t, useLauncher.getState().refreshGame());
  await complete(t, useLauncher.getState().loadMoreGame(true));
  assert.equal(useLauncher.getState().historyBrowsing, true);
  assert.ok(useLauncher.getState().tasks.some(value => value.taskId === id(1199)));
  await complete(t, useLauncher.getState().refreshGame()); assert.equal(useLauncher.getState().historyBrowsing, false);
});
