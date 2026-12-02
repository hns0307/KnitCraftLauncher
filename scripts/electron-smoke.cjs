const { app, BrowserWindow, dialog } = require('electron');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

app.disableHardwareAcceleration();
const offlineCatalog = process.env.OUCL_SMOKE_OFFLINE === '1';
if (offlineCatalog) {
  // Explicit local fixture mode. All other main-process requests are rejected before network access.
  globalThis.fetch = async url => {
    assert.equal(String(url), 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
    return new globalThis.Response(JSON.stringify({ versions: [{ id: '1.20.1', type: 'release', sha1: 'a'.repeat(40),
      url: `https://piston-meta.mojang.com/v1/packages/${'a'.repeat(40)}/1.20.1.json`, releaseTime: '2026-10-24T00:00:00Z' }] }));
  };
}
const timeout = setTimeout(() => { console.error('SMOKE_TIMEOUT'); app.exit(1); }, 45000);
let finished = false;
let fixedPackPlugin;

async function verifyFixedPack(window) {
  const selector = JSON.stringify('[data-plugin="oucl.fixed-pack-preview"] button');
  const run = script => window.webContents.executeJavaScript(script);
  const waitForEntry = enabled => run(`(async () => {
    const deadline = Date.now() + 3000;
    do {
      if (Boolean(document.querySelector(${selector})) === ${enabled}) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    return false;
  })()`);
  await run(`document.querySelector('.top-nav button[data-page="downloads"]').click()`);
  assert.equal(await waitForEntry(true), true);

  const showOpenDialog = dialog.showOpenDialog;
  let finishSelection;
  let chooserCalls = 0;
  let notifyChooser;
  const chooserOpened = new Promise(resolve => { notifyChooser = resolve; });
  dialog.showOpenDialog = () => {
    chooserCalls++;
    notifyChooser();
    return new Promise(resolve => { finishSelection = resolve; });
  };
  try {
    await run(`document.querySelector(${selector}).click()`);
    await chooserOpened;
    const draining = fixedPackPlugin.deactivate();
    assert.equal(fixedPackPlugin.activate(), false);
    await run("window.dispatchEvent(new Event('focus'))");
    assert.equal(await waitForEntry(false), true);
    const disabled = await run('window.oucl.inspectFixedPack(crypto.randomUUID())');
    assert.equal(disabled.ok, false);
    assert.equal(disabled.error.code, 'UNAVAILABLE');
    assert.equal(chooserCalls, 1);
    finishSelection({ canceled: false, filePaths: ['late.mrpack'] });
    await draining;
    assert.equal(fixedPackPlugin.activate(), true);
    await run("window.dispatchEvent(new Event('focus'))");
    assert.equal(await waitForEntry(true), true);
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    const restored = await run('window.oucl.inspectFixedPack(crypto.randomUUID())');
    assert.equal(restored.ok, true);
    assert.equal(restored.data.state, 'cancelled');
  } finally {
    finishSelection?.({ canceled: true, filePaths: [] });
    dialog.showOpenDialog = showOpenDialog;
  }
}

async function run(window) {
  if (finished) return;
  finished = true;
  try {
    window.show();
    const prefs = window.webContents.getLastWebPreferences();
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.nodeIntegration, false);
    const renderer = await window.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 5000;
      while (!document.querySelector('[data-status="connected"]') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      const result = await window.oucl.handshake();
      return { connected: !!document.querySelector('[data-status="connected"]'), bridgeKeys: Object.keys(window.oucl), nodeAbsent: typeof require === 'undefined' && typeof process === 'undefined', result };
    })()`);
    assert.ok(renderer.connected);
    const expectedKeys = JSON.parse(process.env.OUCL_SMOKE_BRIDGE_KEYS);
    assert.ok(expectedKeys.includes('handshake'));
    assert.deepEqual([...renderer.bridgeKeys].sort(), expectedKeys.sort());
    assert.ok(renderer.nodeAbsent);
    const modErrors = await window.webContents.executeJavaScript(`(async () => {
      const id = crypto.randomUUID();
      return [await window.oucl.listMods(id, { instanceId: '../private', expectedRevision: 1 }),
        await window.oucl.checkMods(id, { instanceId: id, expectedRevision: 1 }), await window.oucl.modReport(id),
        await window.oucl.planMod(id, { instanceId: id, expectedRevision: 1, root: { projectId: 'RootProj', versionId: 'RootVer1', fileId: 'a'.repeat(40) }, selections: {} }),
        await window.oucl.getModPlan(id), await window.oucl.cancelModPlan(id, { planRequestId: id, planId: 'a'.repeat(64) })];
    })()`);
    assert.deepEqual(modErrors.map(reply => reply.ok ? 'unexpected-success' : reply.error.code), ['INVALID_ARGUMENT', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE']);
    assert.equal(renderer.result.ok, true);
    // The smoke profile has no game root or private distribution configuration.
    const capabilities = ['roots.v1', 'catalog.v1', 'tools.isolated.v1', 'distribution.preview.v1', 'instances.v1', 'instances.v2',
      'instance-folders.v1', 'tasks.v1', 'downloads.v1', 'java.v1', 'accounts.v1', 'settings.v1', 'accounts.online.v1', 'skin.v1',
      'web-extensions.v1', 'desktop.v1', 'game.v1', 'sessions.v1', 'resources.v1', 'loaders.v1', 'mods.v1', 'task-targets.v1',
      'packs.fixed-preview.v1', 'mods-maintenance-preview.v1'];
    if (process.platform === 'win32' && process.arch === 'x64') capabilities.push('multiplayer.v1');
    assert.deepEqual([...renderer.result.data.capabilities].sort(), capabilities.sort());
    await window.webContents.executeJavaScript(`(async () => {
      document.querySelector('.account-chooser .text-button').click(); await new Promise(resolve=>setTimeout(resolve,80));
      const fields = document.querySelectorAll('.account-form input');
      for (const [index,value] of ['Smoke member','OUCL_Smoke'].entries()) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(fields[index],value); fields[index].dispatchEvent(new Event('input',{bubbles:true})); }
      await new Promise(resolve=>setTimeout(resolve,100)); document.querySelector('.account-form button[type=submit]').click();
      const deadline=Date.now()+3000; while(!document.querySelector('select[aria-label="选择离线账户"] option')?.textContent.includes('OUCL_Smoke') && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,30));
    })()`);
    const accounts = await window.webContents.executeJavaScript('window.oucl.listAccounts()');
    assert.equal(accounts.ok, true); assert.equal(accounts.data.items.length, 1); assert.equal(accounts.data.items[0].gameName, 'OUCL_Smoke'); assert.equal('uuid' in accounts.data.items[0], false);
    const roots = await window.webContents.executeJavaScript('window.oucl.listRoots()');
    assert.equal(roots.ok, true); assert.deepEqual(roots.data.items, []);
    const chooseButton = await window.webContents.executeJavaScript('!!document.querySelector(".root-settings button")');
    assert.ok(chooseButton);
    const catalog = await window.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 14000;
      while (!document.querySelector('.version-list li') && !document.querySelector('.catalog .form-error') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      return { count: document.querySelectorAll('.version-list li').length, first: document.querySelector('.version-list strong')?.textContent, error: !!document.querySelector('.catalog .form-error') };
    })()`);
    assert.ok(catalog.count > 0, 'CATALOG_DID_NOT_LOAD');
    const confirmation = await window.webContents.executeJavaScript(`(async () => {
      const rows = [...document.querySelectorAll('.version-list li')];
      const chosen = rows.find(row => row.querySelector('strong')?.textContent === '1.20.1') || rows[0];
      const id = chosen.querySelector('strong').textContent; chosen.querySelector('button').click();
      await new Promise(resolve => setTimeout(resolve, 100));
      return { selected: document.querySelector('.selected-version')?.textContent === id, disabledWithoutRoot: document.querySelector('.install-confirm .primary')?.disabled === true,
        loaderChoices: [...document.querySelectorAll('.install-confirm label select')[0].options].map(option => option.value) };
    })()`);
    assert.equal(confirmation.selected, true); assert.equal(confirmation.disabledWithoutRoot, true);
    assert.deepEqual(confirmation.loaderChoices, ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']);
    console.log('SMOKE_BRIDGE_AND_ISOLATION_PASS');
    await window.webContents.executeJavaScript(`window.open('https://example.com/')`);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    await new Promise(resolve => setTimeout(resolve, 500));
    const frame = await window.webContents.capturePage({ x: 0, y: 0, width: 1000, height: 680 });
    const directory = path.resolve(process.env.OUCL_SMOKE_REPORT_DIRECTORY ?? 'docs/validation/DOWNLOADS-mod/electron');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'window.png'), frame.toPNG());
    const pages = { home: '.character-card', downloads: '.download-tabs', announcements: '.forum-view', tools: '.feature-center-tabs', settings: '.settings-grid' };
    async function openPage(name) {
      const selector = JSON.stringify(`.top-nav button[data-page="${name}"]`);
      await window.webContents.executeJavaScript(`document.querySelector(${selector}).click()`);
      const shown = await window.webContents.executeJavaScript(`(async () => {
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const button = document.querySelector(${selector});
          if (button.getAttribute('aria-current') === 'page' && button.textContent === document.querySelector('main h1')?.textContent
            && document.querySelector(${JSON.stringify(pages[name])})?.getClientRects().length > 0) return true;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        return false;
      })()`);
      assert.ok(shown, name);
    }
    for (const name of Object.keys(pages)) {
      await openPage(name);
      await writeFile(path.join(directory, `${name === 'announcements' ? 'forum' : name}.png`), (await window.webContents.capturePage()).toPNG());
      const overflow = await window.webContents.executeJavaScript('document.documentElement.scrollWidth > innerWidth'); assert.equal(overflow, false, name);
    }
    await verifyFixedPack(window);
    const settings = await window.webContents.executeJavaScript(`(async()=>{
      const old = await window.oucl.getSettings(); const changed = await window.oucl.updateSettings(crypto.randomUUID(), {expectedRevision:old.data.revision,patch:{memoryMiB:1024,isolationDefault:false}});
      const stale = await window.oucl.updateSettings(crypto.randomUUID(), {expectedRevision:old.data.revision,patch:{memoryMiB:2048}});
      return {changed, stale, actual:await window.oucl.getSettings()};
    })()`);
    assert.equal(settings.changed.ok,true); assert.equal(settings.stale.error.code,'REVISION_CONFLICT'); assert.equal(settings.actual.data.memoryMiB,1024);
    window.setSize(720, 520); await openPage('home'); await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(await window.webContents.executeJavaScript('document.documentElement.scrollWidth > innerWidth'),false);
    await writeFile(path.join(directory,'small-window.png'),(await window.webContents.capturePage()).toPNG());
    const report = {
      timestamp: new Date().toISOString(), status: 'PASS', electron: process.versions.electron, node: process.versions.node,
      contextIsolation: prefs.contextIsolation, sandbox: prefs.sandbox, nodeIntegration: prefs.nodeIntegration,
      bridgeMethods: renderer.bridgeKeys, rendererHasNoNode: renderer.nodeAbsent, handshake: 'PASS', businessCapabilities: renderer.result.data.capabilities, popupDenied: true,
      modBridgeSchemaAndRootChecks: true, fixedPackPluginLifecycle: true,
      actualOfflineAccountDomCreation: true, accountUuidNotExposed: true, javaChooserOperated: false,
      rootsList: 'PASS', directoryButtonRendered: true, nativePickerSelected: false,
      officialCatalogLoaded: !offlineCatalog, localCatalogFixture: offlineCatalog, visibleCatalogItems: catalog.count, firstCatalogVersion: catalog.first,
      versionSelectionRendered: confirmation.selected, loaderChoices: confirmation.loaderChoices, installationBlockedWithoutRoot: confirmation.disabledWithoutRoot,
      pagesRendered: Object.keys(pages), smallWindowNoHorizontalOverflow: true, settingsSaveAndConflict: true,
      packagedPayload: false,
    };
    await writeFile(path.join(directory, 'smoke.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    clearTimeout(timeout);
    await window.webContents.session.closeAllConnections();
    window.destroy();
    app.quit();
  } catch (error) {
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  }
}

(async () => {
  const profile = process.env.OUCL_SMOKE_PROFILE;
  assert.ok(profile && path.basename(profile).startsWith('oucl-smoke-'));
  app.setPath('userData', profile);
  app.on('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', () => { void run(window); });
  });
  if (offlineCatalog) require('./electron-network-fixture.cjs')(globalThis.fetch);
  ({ fixedPackPlugin } = require('../dist/main/index.cjs'));
})();


