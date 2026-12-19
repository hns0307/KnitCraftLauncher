import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createConnection, createServer } from 'node:net';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { IpcMainInvokeEvent } from 'electron';
import { createMultiplayerBridge } from '../src/ipc/preload-multiplayer.js';
import { PluginHost } from '../src/main/plugin-host.js';
import { openPluginSettings } from '../src/main/plugin-settings.js';
import { TaskProviders } from '../src/main/task-providers.js';
import manifest from '../src/plugins/multiplayer/manifest.js';
import { probeMinecraft } from '../src/services/multiplayer/transport.js';
import { MULTIPLAYER_CAPABILITY, MULTIPLAYER_CHANNEL } from '../src/shared/contracts/multiplayer.js';
import type { MultiplayerInput, RoomSnapshot } from '../src/shared/contracts/multiplayer.js';

const source = path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd());
// Poll real I/O independently while the room's three-second status polls use the test clock.
const pause = delay;
type Activate = typeof import('../src/plugins/multiplayer/main.js').default;

/** Bundle only the multiplayer entry with controlled OS interfaces. Keep filesystem checks native. */
async function fixturePlugin(directory: string) {
  const require = createRequire(path.join(source, 'package.json'));
  const { build, transform } = require('esbuild') as typeof import('esbuild');
  const fixture = path.join(source, 'tests/fixtures/multiplayer-engine.ts');
  const bundle = path.join(directory, 'plugin.cjs');
  await build({
    absWorkingDir: source, bundle: true, platform: 'node', format: 'cjs', target: 'node24', outfile: bundle,
    stdin: { resolveDir: source, contents: `
      export { default as activate } from './src/plugins/multiplayer/main.ts';
      export { simulation } from './tests/fixtures/multiplayer-engine.ts';
    ` },
    plugins: [{ name: 'local-room-fixture', setup(builder) {
      builder.onResolve({ filter: /^electron$|^node:os$|^\.\/transport\.js$/ }, args => {
        if (args.path === 'electron' || /[\\/]multiplayer[\\/](service|config)\.ts$/.test(args.importer)) return { path: fixture };
      });
      builder.onLoad({ filter: /[\\/]multiplayer[\\/](main|service)\.ts$/ }, async args => {
        const { code } = await transform(await readFile(args.path, 'utf8'), {
          loader: 'ts', target: 'node24', define: { 'process.platform': '"win32"', 'process.arch': '"x64"' },
        });
        return { contents: code };
      });
    } }],
  });
  // The fixture worker handles only the non-executable marker, never an external archive.
  await writeFile(path.join(directory, 'multiplayer-archive.cjs'), `
    const { workerData: job, parentPort } = require('node:worker_threads');
    const fs = require('node:fs');
    if (job.action === 'import' && job.source === 'fixture.zip') fs.writeFileSync(job.destination, 'fixture');
    parentPort.postMessage(fs.readFileSync(job.destination || job.zip, 'utf8') === 'fixture');
  `);
  await writeFile(path.join(directory, 'helper.marker'), 'fixture');
  return require(bundle) as { activate: Activate; simulation: typeof import('./fixtures/multiplayer-engine.js').simulation };
}

async function client(directory: string, role: string, activate: Activate, gamePort: number, hosts: PluginHost[]) {
  const userData = path.join(directory, role);
  await mkdir(userData);
  const game = { sessionId: randomUUID(), instanceId: randomUUID(), pid: process.pid, detectedPort: gamePort };
  const handlers = new Map<string, (event: IpcMainInvokeEvent, request: unknown) => unknown>();
  const ids = ['oucl.game', manifest.id];
  const host = new PluginHost({ id: 'standard', bundled: ids, enabledByDefault: ids, requiredCapabilities: ['game.v1'] }, [
    { manifest, entry: activate },
    { manifest: { id: 'oucl.game', sdkVersion: 1, version: '1.0.0', services: ['processes'], capabilities: ['game.v1'] },
      entry(context) {
        context.provide('processes', {
          getOwnedLanSession: id => role === 'host' && id === game.sessionId ? game : undefined,
          listOwnedLanSessions: () => role === 'host' ? [game] : [],
          wait: () => new Promise(() => {}),
        });
      } },
  ], {
    ...await openPluginSettings(userData, false),
    environment: {
      userData, metadata: '', worker: name => name,
      packaged: name => path.join(directory, name === 'oucl-room-process.exe' ? 'helper.marker' : name),
      transport: async () => { throw new Error('No network transport in this fixture'); },
      tasks: new TaskProviders(() => undefined), onGamesIdle() {}, async hideBeforeDialog() {}, registerDialogGuard: () => () => {},
    },
    authorize: () => () => true,
    register(channel, call) {
      assert.equal(handlers.has(channel), false);
      handlers.set(channel, call);
      return () => { handlers.delete(channel); };
    },
  });
  hosts.push(host);
  await host.start();
  const { multiplayer } = createMultiplayerBridge({
    async invoke(channel, request) {
      return handlers.get(channel)?.({ sender: { id: 1 } } as IpcMainInvokeEvent, request);
    },
    on() { throw new Error('Unexpected subscription'); },
    removeListener() { throw new Error('Unexpected subscription'); },
  });
  async function request(payload: MultiplayerInput) {
    const result = await multiplayer(payload);
    assert.ok(result.ok, result.ok ? undefined : result.error.code);
    return result;
  }
  const toggle = (enabled: boolean) => host.configure({ kind: 'enable', enabled, id: manifest.id }, () => true);
  async function phase(expected: RoomSnapshot['phase'] | null) {
    const end = Date.now() + 10000;
    do {
      const { data } = await request({ action: 'snapshot' });
      if ((data.room?.phase ?? null) === expected) return data.room;
      if (data.room?.phase === 'failed') throw new Error(data.room.problem);
      await pause(10);
    } while (Date.now() < end);
    throw new Error('Expected room phase ' + expected);
  }
  assert.ok(host.capabilities().includes(MULTIPLAYER_CAPABILITY));
  assert.equal((await request({ action: 'importEngine' })).data.engineInstalled, true);
  return { host, handlers, game, request, multiplayer, toggle, phase };
}

async function startRoom(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kcl-room-'));
  const hosts: PluginHost[] = [];
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.once('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    socket.once('data', bytes => {
      // A separate fixture connection stays open until the guest leaves.
      if (bytes[0] === 0) { socket.write(Buffer.from([1])); return; }
      const status = Buffer.from(JSON.stringify({ version: {}, description: 'controlled game' }));
      socket.end(Buffer.concat([Buffer.from([status.length + 2, 0, status.length]), status]));
    });
  });
  t.after(async () => {
    await Promise.all(hosts.map(host => host.close()));
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise<void>(resolve => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { activate, simulation } = await fixturePlugin(directory);
  simulation.gamePort = address.port;
  const owner = await client(directory, 'host', activate, address.port, hosts);
  const guest = await client(directory, 'guest', activate, address.port, hosts);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = await owner.request({ action: 'host', sessionId: owner.game.sessionId });
  assert.deepEqual(started.data.games, [{ sessionId: owner.game.sessionId, instanceId: owner.game.instanceId, detectedPort: address.port }]);
  assert.equal('invite' in started, false);
  const waiting = await owner.phase('waiting');
  assert.equal(waiting?.gamePort, address.port);
  const { invite } = await owner.request({ action: 'invite' });
  assert.ok(invite);
  return { directory, sockets, server, simulation, owner, guest, invite, waiting };
}

test('loopback room peers reconnect, protect active plugins and drain before reactivation', { timeout: 30000 }, async t => {
  const { directory, sockets, simulation, owner, guest, invite, waiting } = await startRoom(t);
  await guest.request({ action: 'join', invite });
  const connected = await guest.phase('connected');
  assert.ok(connected?.localPort);
  assert.equal(connected.id, waiting?.id);
  assert.equal(connected.transport, 'lan');
  assert.equal(connected.members.length, 2);
  const signal = new AbortController().signal;
  assert.equal(await probeMinecraft(connected.localPort, signal), true);
  for (const side of [owner, guest]) {
    await assert.rejects(side.toggle(false), { block: 'busy' });
    assert.ok(side.host.capabilities().includes(MULTIPLAYER_CAPABILITY));
    assert.ok(side.handlers.has(MULTIPLAYER_CHANNEL));
  }

  simulation.connected = false;
  t.mock.timers.tick(3000);
  const reconnecting = await guest.phase('reconnecting');
  assert.equal(reconnecting?.localPort, undefined);
  assert.equal(reconnecting?.transport, 'unknown');
  assert.equal(await probeMinecraft(connected.localPort, signal), false);
  await owner.phase('waiting');
  simulation.connected = true;
  t.mock.timers.tick(3000);
  const rejoined = await guest.phase('connected');
  await owner.phase('connected');
  assert.equal(rejoined?.localPort, connected.localPort);
  assert.equal(rejoined?.transport, 'lan');
  assert.equal(await probeMinecraft(connected.localPort, signal), true);

  const stream = createConnection({ host: '127.0.0.1', port: connected.localPort });
  sockets.add(stream);
  stream.once('error', () => stream.destroy());
  const closed = new Promise<void>(resolve => { stream.once('close', () => resolve()); });
  stream.write(Buffer.from([0]));
  const [confirmation] = await once(stream, 'data', { signal: AbortSignal.timeout(5000) });
  assert.deepEqual(confirmation, Buffer.from([1]));
  assert.equal(stream.destroyed, false);
  assert.equal((await guest.request({ action: 'leave' })).data.room, null);
  await closed;
  assert.equal(stream.destroyed, true);
  assert.equal(await probeMinecraft(connected.localPort, signal), false);
  await guest.request({ action: 'join', invite });
  const next = await guest.phase('connected');
  assert.ok(next?.localPort);
  guest.host.windowHidden(1);
  await guest.phase(null);
  assert.equal(await probeMinecraft(next.localPort, signal), false);
  assert.equal((await owner.request({ action: 'leave' })).data.room, null);
  assert.equal(simulation.starts, 3);
  assert.equal(simulation.stops, simulation.starts);
  assert.equal(simulation.running.size, 0);
  assert.equal((await readdir(directory, { recursive: true })).some(name => path.basename(name).startsWith('runtime-')), false);

  for (const side of [owner, guest]) {
    await side.toggle(false);
    assert.deepEqual(side.host.capabilities(), ['game.v1']);
    assert.equal(side.handlers.has(MULTIPLAYER_CHANNEL), false);
    const disabled = await side.multiplayer({ action: 'snapshot' });
    assert.ok(!disabled.ok);
    assert.equal(disabled.error.code, 'UNAVAILABLE');
    const state = () => side.host.snapshot().plugins.find(plugin => plugin.id === manifest.id)?.state;
    for (let i = 0; i < 100 && state() === 'draining'; i++) await pause(10);
    assert.equal(state(), 'disabled');
    await side.toggle(true);
    const snapshot = await side.request({ action: 'snapshot' });
    assert.equal(snapshot.data.room, null);
    assert.equal(snapshot.data.engineInstalled, true);
    const stale = await side.multiplayer({ action: 'invite' });
    assert.ok(!stale.ok);
    assert.equal(stale.error.code, 'ROOM_UNAVAILABLE');
  }
});

test('guest engine exit during a pending status probe preserves failure and permits a fresh join', { timeout: 30000 }, async t => {
  const { server, simulation, guest, owner, invite } = await startRoom(t);
  await guest.request({ action: 'join', invite });
  const connected = await guest.phase('connected');
  assert.ok(connected?.localPort);

  // Interrupt a real loopback probe after the host accepts TCP, before the status response.
  const probing = once(server, 'connection', { signal: AbortSignal.timeout(5000) });
  t.mock.timers.tick(3000);
  await probing;
  const exitGuest = simulation.running.get('guest');
  assert.ok(exitGuest);
  exitGuest();
  const { room } = (await guest.request({ action: 'snapshot' })).data;
  assert.equal(room?.problem, 'ENGINE_START_FAILED');
  assert.equal(room.phase, 'failed');
  assert.equal(room.transport, 'unknown');
  assert.deepEqual(room.members, []);
  assert.equal(room.localPort, undefined);
  assert.equal(await probeMinecraft(connected.localPort, new AbortController().signal), false);

  await guest.request({ action: 'join', invite });
  const rejoined = await guest.phase('connected');
  assert.equal(rejoined?.problem, undefined);
  assert.equal(rejoined?.id, connected.id);
  assert.equal((await guest.request({ action: 'leave' })).data.room, null);
  assert.equal((await owner.request({ action: 'leave' })).data.room, null);
  assert.equal(simulation.starts, 3);
  assert.equal(simulation.stops, simulation.starts);
  assert.equal(simulation.running.size, 0);
});
