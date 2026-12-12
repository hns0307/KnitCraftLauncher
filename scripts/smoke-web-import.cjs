const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { webContents } = require('electron');
const { setTimeout: delay } = require('node:timers/promises');
const { Response, ReadableStream } = globalThis;
const { verifySave } = require('./portable-relocation-fixture.cjs');

/** Serve repository-owned bytes only in the new, isolated, in-memory site partition. */
module.exports = async function verifyWebImport(window, toggle, minecraft, taskResult) {
  const origin = 'https://packs.example.org';
  const filename = 'OUCL-PE-Forge-Smoke-1.0.0.mrpack';
  const samples = new Map([
    [filename, await readFile('docs/work-packages/P-E/sample/' + filename)],
    ['retry.mrpack', await readFile(process.env.OUCL_SMOKE_WEB_PACK)],
  ]);
  const invoke = action => window.webContents.executeJavaScript('window.oucl.webExtensions(' + JSON.stringify(action) + ')');
  const web = async action => {
    const result = await invoke(action);
    assert.ok(result.ok, 'SMOKE_WEB_' + action.kind + '_' + result.error);
    return result.data;
  };
  const state = () => web({ kind: 'state' });
  const until = async (condition, stage) => {
    const deadline = Date.now() + 8000;
    let snapshot;
    do {
      snapshot = await state();
      if (condition(snapshot)) return snapshot;
      await delay(40);
    } while (Date.now() < deadline);
    throw new Error('SMOKE_WEB_' + stage + '_' + snapshot.tabs[0]?.status + '_' + snapshot.downloads[0]?.status);
  };
  const before = new Set(webContents.getAllWebContents().map(item => item.id));
  const created = await web({ kind: 'newTab' });
  const tabId = created.activeId;
  assert.ok(tabId && created.packImport);
  const view = webContents.getAllWebContents().find(item => !before.has(item.id));
  assert.ok(view && view.session !== window.webContents.session);
  const partition = view.session;
  const resolveHost = partition.resolveHost;
  const restore = async enabled => {
    assert.ok((await toggle(window, 'oucl.pack-import', enabled)).ok);
    const reply = await window.webContents.executeJavaScript('window.oucl.handshake()');
    assert.ok(reply.ok && reply.data.capabilities.includes('web-extensions.v1'));
    assert.equal(reply.data.capabilities.includes('packs.import.v1'), enabled);
    assert.equal((await state()).packImport, enabled);
  };
  let finish;
  // The real tab still validates HTTPS, navigation and download ownership. No request leaves this partition.
  partition.resolveHost = async name => ({ endpoints: name === 'packs.example.org' ? [{ address: '93.184.216.34' }] : [] });
  partition.protocol.handle('https', request => {
    const url = new URL(request.url);
    if (url.origin !== origin) return Response.error();
    const name = url.pathname.slice(1);
    const bytes = samples.get(name);
    if (bytes) {
      const stream = new ReadableStream({ start(controller) {
        controller.enqueue(bytes.subarray(0, 1));
        finish = () => { controller.enqueue(bytes.subarray(1)); controller.close(); };
      } });
      return new Response(stream, { headers: {
        'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length),
        'Content-Disposition': 'attachment; filename="' + name + '"',
      } });
    }
    if (url.pathname !== '/first' && url.pathname !== '/next') return new Response(null, { status: 404 });
    const sample = url.pathname === '/first' ? filename : 'retry.mrpack';
    return new Response('<!doctype html><title>Pack fixture</title><a download href="/' + sample + '">download</a>',
      { headers: { 'Content-Type': 'text/html' } });
  });
  try {
    await web({ kind: 'layout', bounds: { x: 20, y: 130, width: 460, height: 240 } });
    const navigate = async suffix => {
      const url = origin + suffix;
      await web({ kind: 'navigate', tabId, url });
      await until(data => data.tabs.some(tab => tab.id === tabId && tab.status === 'ready' && tab.url === url), 'NAVIGATE');
      assert.equal(await view.executeJavaScript("typeof window.oucl === 'undefined' && typeof require === 'undefined'"), true);
    };
    const download = async () => {
      await view.executeJavaScript("document.querySelector('a').click()", true);
      const pending = await until(data => data.downloads[0]?.status === 'confirmation', 'CONFIRM');
      const downloadId = pending.downloads[0].id;
      await web({ kind: 'download', downloadId });
      assert.ok(finish); finish(); finish = undefined;
      const downloaded = await until(data => data.downloads[0]?.status === 'ready', 'INSPECT');
      assert.equal(downloaded.downloads[0].packPreview?.minecraft, '1.20.1');
      return downloaded.downloads[0];
    };
    await navigate('/first');
    const downloaded = await download();
    assert.match(downloaded.packPreview.loader, /^forge /);
    const downloadId = downloaded.id;
    await restore(false);
    await navigate('/next');
    const denied = await invoke({ kind: 'installPack', name: 'Pack smoke', downloadId });
    assert.equal(denied.error, 'UNSUPPORTED_IMPORT');
    await restore(true);
    if (process.env.OUCL_SMOKE_JAVA) {
      assert.ok((await toggle(window, 'oucl.forge', false)).ok);
      try {
        assert.ok((await state()).packImport);
        const disabled = await invoke({ kind: 'installPack', name: 'Pack smoke', downloadId });
        assert.equal(disabled.error, 'UNSUPPORTED_IMPORT');
      } finally { assert.ok((await toggle(window, 'oucl.forge', true)).ok); }
      console.log('SMOKE_WEB_PACK_LOADER_DISABLED_PASS');
    }
    assert.deepEqual((await state()).downloads[0], downloaded);
    await web({ kind: 'removeDownload', downloadId });
    const retry = await download();
    assert.equal(retry.packPreview.loader, 'vanilla');
    assert.equal(retry.packPreview.overrides, 2);
    if (process.env.OUCL_SMOKE_JAVA) await verifyRetry(window, retry.id, web, invoke, minecraft, taskResult);
    await web({ kind: 'removeDownload', downloadId: retry.id });
    assert.equal((await state()).downloads.length, 0);
    console.log('SMOKE_WEB_PACK_TOGGLE_PASS');
  } finally {
    try {
      await web({ kind: 'closeTab', tabId });
      await web({ kind: 'deactivate' });
    } finally {
      partition.protocol.unhandle('https');
      partition.resolveHost = resolveHost;
    }
  }
};

/** Exercise the actual IPC bridges with a local JVM and the existing portable instance as a control. */
async function verifyRetry(window, downloadId, web, invoke, minecraft, taskResult) {
  const original = JSON.parse(await readFile(path.join(process.env.OUCL_SMOKE_PROFILE, 'smoke-game.json'), 'utf8'));
  const { rootId, accountId } = original;
  const call = async (method, ...args) => {
    const reply = await window.webContents.executeJavaScript('window.oucl.' + method + '(...' + JSON.stringify(args) + ')');
    assert.ok(reply.ok, method + '_' + reply.error?.code);
    return reply.data;
  };
  const list = async () => (await call('listInstances', { rootId, limit: 10 })).items;
  const [initial] = await list();
  assert.equal(initial.instanceId, original.instanceId);
  const action = { kind: 'installPack', name: 'Retry instance', downloadId };
  const install = async () => {
    const item = (await web(action)).downloads[0];
    assert.equal(item.id, downloadId);
    assert.ok(item.packTaskId);
    return item.packTaskId;
  };
  const gate = minecraft.holdAssetIndex();
  let first;
  try {
    first = await install();
    await gate.entered;
    assert.equal((await invoke(action)).error, 'REQUEST_CONFLICT');
    assert.ok((await call('controlTask', first, 'cancel')).accepted);
  } finally { gate.release(); }
  const deadline = Date.now() + 10000;
  while ((await call('getTask', first)).snapshot.state !== 'cancelled') {
    assert.ok(Date.now() < deadline, 'SMOKE_WEB_PACK_CANCEL');
    await delay(50);
  }
  const cancelled = (await list()).find(item => item.state === 'cancelled' && item.displayName === action.name);
  assert.ok(cancelled);
  const second = await install();
  assert.notEqual(second, first);
  const { instanceId } = (await taskResult(window, second)).result;
  assert.notEqual(instanceId, cancelled.instanceId);
  assert.notEqual(instanceId, initial.instanceId);
  const all = await list();
  assert.deepEqual(all.find(item => item.instanceId === initial.instanceId), initial);
  const ready = all.find(item => item.instanceId === instanceId);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.isolation, 'on');
  assert.equal((await call('getTask', first)).snapshot.state, 'cancelled');
  assert.equal((await invoke(action)).error, 'REQUEST_CONFLICT');
  minecraft.blockNetwork();
  const launch = await call('launchGame', globalThis.crypto.randomUUID(), { instanceId, accountId, expectedRevision: ready.revision });
  const { sessionId } = (await taskResult(window, launch.taskId)).result;
  const game = path.join(process.env.OUCL_SMOKE_GAMES, 'roots', rootId, '.minecraft', 'versions', instanceId);
  try {
    const end = Date.now() + 8000;
    for (;;) {
      try {
        if (await readFile(path.join(game, 'smoke-pack-opened.dat'), 'utf8') === 'layer=client') break;
      } catch (error) { if (!['ENOENT', 'EBUSY'].includes(error.code)) throw error; }
      assert.ok(Date.now() < end, 'SMOKE_WEB_PACK_READ_CONFIG');
      await delay(50);
    }
  } finally {
    const stop = await call('stopGame', globalThis.crypto.randomUUID(), { sessionId, mode: 'force', confirmed: true });
    await taskResult(window, stop.taskId);
  }
  assert.equal((await call('getSession', sessionId)).state, 'exited');
  await verifySave(window, original);
  assert.equal(minecraft.deniedRequests(), 0);
  console.log('SMOKE_WEB_PACK_CANCEL_RETRY_JVM_PASS');
}
