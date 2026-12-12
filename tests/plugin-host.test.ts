import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { IpcMainInvokeEvent } from 'electron';
import { PluginHost, PluginHostError } from '../src/main/plugin-host.js';
import type { MainPlugin } from '../src/main/plugin-host.js';
import { defaultPluginSettings, openPluginSettings } from '../src/main/plugin-settings.js';
import type { PluginSettings } from '../src/main/plugin-settings.js';
import { TaskProviders } from '../src/main/task-providers.js';
import type { PluginEnvironment } from '../src/main/plugin-services.js';
import type { Capability, PluginManifest } from '../src/shared/plugins/manifest.js';
import { createPluginBridges } from '../src/ipc/plugin-bridges.js';
import { activeContributions, choosePage, pagesOf } from '../src/ui/plugins/registry.js';
import type { RendererPlugin } from '../src/ui/plugins/contracts.js';
import { DEFAULT_PLUGIN_APPEARANCE } from '../src/shared/contracts/plugins.js';

function manifest(name: string, details: Partial<PluginManifest> = {}): PluginManifest {
  return { id: 'oucl.' + name, version: '1.0.0', sdkVersion: 1, ...details };
}
const dep = (id: string, optional = false, major = 1) => ({ id: 'oucl.' + id, optional, major });
const event = Object.freeze({}) as IpcMainInvokeEvent;
const permitted = () => true;

function fixture(plugins: MainPlugin[], requiredCapabilities: Capability[] = [], settings = defaultPluginSettings(),
  save: (next: PluginSettings) => Promise<void> = () => Promise.resolve()) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>();
  let authorized = true;
  const environment: PluginEnvironment = {
    userData: '', metadata: '', worker: name => name, packaged: name => name, transport: fetch,
    tasks: new TaskProviders(() => undefined), onGamesIdle() {}, async hideBeforeDialog() {},
    registerDialogGuard: () => () => {},
  };
  const ids = plugins.map(item => item.manifest.id);
  const host = new PluginHost({ id: 'campus', bundled: ids, enabledByDefault: ids, requiredCapabilities }, plugins, {
    environment, settings, authorize: () => () => authorized, save,
    register(channel, call) {
      assert.ok(!handlers.has(channel));
      handlers.set(channel, call);
      return () => { handlers.delete(channel); };
    },
  });
  return { host, handlers, rejectSender() { authorized = false; } };
}

test('publishes an enabled plugin only after the preference saves', async () => {
  const id = 'oucl.preview';
  const capability = 'preview.v1';
  const settings = { ...defaultPluginSettings(), enabled: { [id]: false } };
  const entry: MainPlugin = {
    manifest: manifest('preview', { capabilities: [capability], channels: ['test:preview'] }),
    entry: context => { context.handle('test:preview', (_event, _input, trusted) => trusted()); },
  };
  const pendingSaves: { begin(): void; settle(error?: Error): void }[] = [];
  const save = () => new Promise<void>((resolve, reject) => {
    const request = pendingSaves.shift()!;
    request.settle = error => { if (error) reject(error); else resolve(); };
    request.begin();
  });
  const { host, handlers } = fixture([entry], [], settings, save);
  await host.start();

  async function attempt(error?: Error) {
    const request: { begin(): void; settle(error?: Error): void } = { begin() {}, settle() {} };
    const started = new Promise<void>(resolve => { request.begin = resolve; });
    pendingSaves.push(request);
    const pending = host.configure({ kind: 'enable', id, enabled: true }, permitted);
    const result = pending.then(() => 'saved', () => 'failed');
    await started;
    const before = { capabilities: host.capabilities(), authorized: handlers.get('test:preview')?.(event, {}) };
    request.settle(error);
    assert.equal(await result, error ? 'failed' : 'saved');
    assert.deepEqual(before, { capabilities: [], authorized: false });
  }

  await attempt(new Error('preference write failed'));
  assert.deepEqual(host.capabilities(), []);
  assert.equal(handlers.has('test:preview'), false);
  await attempt();
  assert.deepEqual(host.capabilities(), [capability]);
  assert.equal(handlers.get('test:preview')?.(event, {}), true);
});

test('resolves versioned dependencies and disposes in reverse order', async () => {
  const operations: string[] = [];
  const plugins = [
    { manifest: manifest('feature', { dependencies: [dep('base')], channels: ['test:read'], capabilities: ['feature.v1'] }),
      entry(context) {
        operations.push('feature');
        context.onDispose(() => { operations.push('release-feature'); });
        context.handle('test:read', (_event, input, trusted) => trusted() ? input : 'rejected');
      } },
    { manifest: manifest('base', { capabilities: ['base.v1'] }),
      entry(context) {
        operations.push('base');
        context.onDispose(() => { operations.push('release-base'); });
      } },
  ] satisfies MainPlugin[];
  const { host, handlers, rejectSender } = fixture(plugins, ['base.v1']);
  await host.start();
  assert.deepEqual(operations, ['base', 'feature']);
  assert.deepEqual(host.capabilities(), ['base.v1', 'feature.v1']);
  assert.equal(handlers.get('test:read')?.(event, 7), 7);
  rejectSender();
  assert.equal(handlers.get('test:read')?.(event, 7), 'rejected');
  await assert.rejects(host.configure({ kind: 'enable', id: 'oucl.base', enabled: false }, permitted), { block: 'required' });
  await host.close();
  assert.deepEqual(operations, ['base', 'feature', 'release-feature', 'release-base']);
  assert.equal(handlers.size, 0);
});

test('isolates failed, missing and cyclic activations and skips missing optional providers', async () => {
  const released: string[] = [];
  const plugins: MainPlugin[] = [
    { manifest: manifest('fails', { capabilities: ['bad.v1'], channels: ['test:bad'] }), entry(context) {
      context.onDispose(() => { released.push('first'); });
      context.handle('test:bad', () => true);
      context.onDispose(() => { released.push('second'); });
      throw new Error('failure');
    } },
    { manifest: manifest('usable', { capabilities: ['usable.v1'], dependencies: [dep('fails', true), dep('absent', true)] }) },
    { manifest: manifest('newer', { dependencies: [dep('usable', false, 2)] }) },
    { manifest: manifest('needs', { dependencies: [dep('absent')] }) },
    { manifest: manifest('left', { dependencies: [dep('right')] }) },
    { manifest: manifest('right', { dependencies: [dep('left')] }) },
  ];
  const { host, handlers } = fixture(plugins);
  await host.start();
  assert.deepEqual(host.capabilities(), ['usable.v1']);
  assert.deepEqual(released, ['second', 'first']);
  assert.equal(handlers.size, 0);
  for (const [id, block] of [['fails', 'failed'], ['newer', 'incompatible'], ['needs', 'missing'], ['left', 'cycle'], ['right', 'cycle']]) {
    const status = host.snapshot().plugins.find(plugin => plugin.id === 'oucl.' + id);
    assert.equal(status?.block, block, id);
  }
  await host.close();
});

test('disable revokes saved handlers and waits for the old owner to drain before enabling', async () => {
  let release!: () => void;
  const reservation = new Promise<void>(resolve => { release = resolve; });
  const { host, handlers } = fixture([{ manifest: manifest('preview', { capabilities: ['preview.v1'], channels: ['test:preview'] }),
    entry(context) {
      context.handle('test:preview', (_event, _input, trusted) => trusted());
      context.onDispose(() => reservation);
    } }]);
  await host.start();
  const previous = handlers.get('test:preview')!;
  assert.equal(previous(event, null), true);
  await host.configure({ kind: 'enable', id: 'oucl.preview', enabled: false }, permitted);
  assert.equal(handlers.has('test:preview'), false);
  assert.equal(previous(event, null), false);
  assert.deepEqual(host.capabilities(), []);
  await assert.rejects(host.configure({ kind: 'enable', id: 'oucl.preview', enabled: true }, permitted), PluginHostError);
  release();
  await reservation;
  await host.configure({ kind: 'enable', id: 'oucl.preview', enabled: true }, permitted);
  assert.equal(handlers.size, 1);
  await host.close();
});

test('keeps an occupied plugin active and rolls back an enable when settings cannot be saved', async () => {
  let saved: PluginSettings | undefined;
  let busy = true;
  const plugin: MainPlugin = { manifest: manifest('worker', { capabilities: ['worker.v1'], channels: ['test:worker'] }),
    entry(context) { context.whileBusy(() => busy); context.handle('test:worker', () => undefined); } };
  const { host, handlers } = fixture([plugin], [], defaultPluginSettings(), async next => {
    if (saved) throw new Error('disk');
    saved = next;
  });
  await host.start();
  await assert.rejects(host.configure({ kind: 'enable', id: 'oucl.worker', enabled: false }, permitted), { block: 'busy' });
  busy = false;
  await host.configure({ kind: 'enable', id: 'oucl.worker', enabled: false }, permitted);
  assert.equal(saved?.enabled['oucl.worker'], false);
  await assert.rejects(host.configure({ kind: 'enable', id: 'oucl.worker', enabled: true }, permitted), /disk/);
  assert.equal(handlers.size, 0);
  assert.deepEqual(host.capabilities(), []);
  await host.close();
});

test('persisted choices survive a restart and a future settings record is preserved', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'oucl-plugin-settings-'));
  try {
    const original = await openPluginSettings(temporary, false);
    const appearance = { theme: 'oucl.theme.blue', workbench: 'oucl.theme.campus', pages: { home: 'oucl.theme.home' } };
    const enabled = { 'oucl.preview': false };
    await original.save({ version: 1, enabled, appearance });
    const reopened = await openPluginSettings(temporary, true);
    const { host } = fixture([{ manifest: manifest('preview', { capabilities: ['preview.v1'] }) }], [], reopened.settings);
    await host.start();
    assert.deepEqual(host.capabilities(), []);
    assert.deepEqual(host.snapshot().appearance, appearance);
    host.restoreForSession();
    assert.deepEqual(host.snapshot().appearance, DEFAULT_PLUGIN_APPEARANCE);
    assert.deepEqual((await openPluginSettings(temporary, false)).settings.appearance, appearance);
    await host.close();
    await writeFile(path.join(temporary, 'plugins.json'), '{"version":2}');
    const future = await openPluginSettings(temporary, false);
    assert.deepEqual(future.settings, defaultPluginSettings());
    await assert.rejects(future.save(defaultPluginSettings()), /PLUGIN_SETTINGS_UNAVAILABLE/);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('preload factory can invoke only the channels of its declared plugin', async () => {
  const calls: string[] = [];
  /* The test dispatcher implements only invocation because these plugins declare no events. */
  const ipc = {
    invoke(channel: string) { calls.push(channel); return Promise.resolve(true); },
  } as Parameters<typeof createPluginBridges>[1];
  const bridge = createPluginBridges([{
    manifest: manifest('bridge', { channels: ['test:allowed'] }),
    entry: transport => ({ read: () => transport.invoke('test:allowed'), other: () => transport.invoke('test:undeclared') }),
  }], ipc) as { read(): Promise<boolean>; other(): Promise<unknown> };
  assert.equal(await bridge.read(), true);
  assert.throws(() => bridge.other(), /Undeclared/);
  assert.deepEqual(calls, ['test:allowed']);
});

test('orders shared slots, reserves official routes, and falls back for disabled or failed selections', () => {
  const component = () => null;
  const plugins: RendererPlugin[] = [
    { manifest: manifest('second'), entry: [
      { kind: 'slot', id: 'card', slot: 'home.cards', order: 8, component },
      { kind: 'page', id: 'claimed', route: 'home', order: -1, label: 'pluginCampusHome', component },
    ] },
    { manifest: manifest('workbench'), entry: [{ kind: 'page', id: 'home', route: 'home', label: 'uiHome', component }] },
    { manifest: manifest('first'), entry: [
      { kind: 'slot', id: 'card', slot: 'home.cards', order: 8, component },
      { kind: 'replacement', id: 'use', route: 'home', label: 'pluginCampusHome', component },
      { kind: 'slot', id: 'optional', slot: 'home.cards', requires: ['unavailable.v1'], component },
    ] },
  ];
  const appearance = { ...DEFAULT_PLUGIN_APPEARANCE, pages: { home: 'oucl.first.use' } };
  const contributions = activeContributions(plugins, new Set(plugins.map(plugin => plugin.manifest.id)), new Set());
  assert.deepEqual(contributions.filter(item => item.kind === 'slot').map(item => item.id), ['oucl.first.card', 'oucl.second.card']);
  assert.deepEqual(pagesOf(contributions).map(item => item.id), ['oucl.workbench.home']);
  assert.equal(choosePage(contributions, 'home', appearance, new Set()).replacement?.id, 'oucl.first.use');
  assert.equal(choosePage(contributions, 'home', appearance, new Set(['oucl.first.use'])).replacement, undefined);
  assert.equal(choosePage(contributions.filter(item => item.plugin !== 'oucl.first'), 'home', appearance, new Set()).replacement, undefined);
});

test('an inactive task provider leaves its original task history readable and cannot mutate it', async () => {
  const taskId = '00000000-0000-4000-8000-000000000001';
  const root = '00000000-0000-4000-8000-000000000002';
  const stored = { taskId, ownerId: root, kind: 'download',
    execution: { state: 'queued', revision: 2, attempt: 0, lastSequence: 0, bytesDone: 0 } } as const;
  const archived = { ...stored, taskId: '00000000-0000-4000-8000-000000000003',
    execution: { ...stored.execution, state: 'failed', revision: 4 } } as const;
  const repository = {
    get: async (owner: string, id: string) => owner === root ? [stored, archived].find(task => task.taskId === id) : undefined,
    listTasks: async () => [stored, archived],
    readResources: async () => ({ data: { rootId: root, items: [{ taskId }] } }),
    readModJobs: async () => undefined, readModConfirmations: async () => [],
  } as unknown as NonNullable<ReturnType<ConstructorParameters<typeof TaskProviders>[0]>>;
  const tasks = new TaskProviders(() => repository);
  const snapshot = { taskId, kind: 'download', state: 'queued', stage: 'queued', revision: 2, bytesDone: 0 } as const;
  let live = true;
  let writes = 0;
  const release = tasks.register(['download'], {
    get: async () => ({ snapshot }), list: async () => [snapshot], async cancel() { writes++; },
  }, () => live);
  await tasks.cancel(root, taskId);
  assert.equal(writes, 1);
  assert.equal((await tasks.get(root, taskId))?.snapshot.state, 'queued');
  live = false;
  const history = await tasks.list(root);
  assert.deepEqual(history.map(item => [item.taskId, item.state, item.revision]), [[taskId, 'needsRecovery', 2], [archived.taskId, 'failed', 4]]);
  assert.equal((await tasks.get(root, archived.taskId))?.snapshot.state, 'failed');
  assert.equal((await tasks.get(root, taskId))?.snapshot.taskId, taskId);
  await assert.rejects(tasks.cancel(root, taskId), { code: 'UNAVAILABLE' });
  assert.equal(writes, 1);
  release();
});
