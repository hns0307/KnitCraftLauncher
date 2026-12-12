const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { randomUUID } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { capturePageEvidence } = require('./smoke-page-capture.cjs');
const verifyMultiplayer = require('./smoke-multiplayer.cjs');
const { seedSave, verifyGameReadSave, verifyRelocation, verifySave } = require('./portable-relocation-fixture.cjs');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
const offlineCatalog = process.env.OUCL_SMOKE_OFFLINE === '1';
const minecraft = offlineCatalog ? require('./minecraft-smoke-fixture.cjs')(process.env.OUCL_SMOKE_JAR) : undefined;
if (minecraft) globalThis.fetch = minecraft.fetch;
const timeout = setTimeout(() => { console.error('SMOKE_TIMEOUT'); app.exit(1); }, 65000);
let finished = false;
const { edition, manifests } = JSON.parse(process.env.OUCL_SMOKE_CATALOG);
const campus = edition.id === 'campus';
const fullEdition = edition.id !== 'minimal';
const relocate = process.env.OUCL_SMOKE_MODE === 'relocate';
const webImport = process.env.OUCL_SMOKE_MODE === 'web-import';
const restart = relocate || webImport || process.env.OUCL_SMOKE_MODE === 'restart';
const offlineProfile = { displayName: '玩家甲', gameName: 'OUCL_Smoke' };
const selection = process.env.OUCL_SMOKE_SELECTION && require('./smoke-launch-selection.cjs')(process.env.OUCL_SMOKE_SELECTION, offlineProfile.gameName);
const channels = new Set();
const handle = ipcMain.handle.bind(ipcMain);
const removeHandler = ipcMain.removeHandler.bind(ipcMain);
ipcMain.handle = (channel, callback) => {
  handle(channel, selection ? selection.handler(channel, callback) : callback);
  channels.add(channel);
};
ipcMain.removeHandler = channel => {
  removeHandler(channel);
  channels.delete(channel);
};

async function plugins(window, payload) {
  return window.webContents.executeJavaScript('window.oucl.plugins(' + JSON.stringify(payload) + ')');
}

const toggle = (window, id, enabled) => plugins(window, { kind: 'enable', id, enabled });

async function verifyRegistrations(window, handshake) {
  const snapshot = await plugins(window, { kind: 'list' });
  assert.ok(snapshot.ok);
  assert.equal(snapshot.data.edition, edition.id);
  assert.deepEqual(snapshot.data.plugins.map(item => item.id).sort(), [...edition.bundled].sort());
  const configured = snapshot.data.plugins.filter(item => item.state === 'enabled').map(item => item.id);
  const active = manifests.filter(item => configured.includes(item.id));
  const handlers = active.flatMap(item => item.channels ?? []);
  const capabilities = active.flatMap(item => item.capabilities ?? []);
  assert.deepEqual([...new Set(handshake.data.capabilities)].sort(), [...new Set(capabilities)].sort());
  assert.deepEqual([...channels].sort(), ['app:handshake', 'app:plugins', ...handlers].sort());
  const enabledDefaults = edition.enabledByDefault.filter(id => id !== 'oucl.microsoft'
    && (id !== 'oucl.multiplayer' || process.platform === 'win32' && process.arch === 'x64'));
  if (restart) {
    enabledDefaults.splice(enabledDefaults.indexOf('oucl.java-download'), 1);
    if (fullEdition) enabledDefaults.splice(enabledDefaults.indexOf('oucl.fixed-pack-preview'), 1);
    if (campus) enabledDefaults.push('oucl.campus-notice', 'oucl.campus-workbench');
  }
  assert.deepEqual(configured.sort(), enabledDefaults.sort());
}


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
    const stopped = await toggle(window, 'oucl.fixed-pack-preview', false);
    assert.ok(stopped.ok);
    assert.equal(channels.has('packs:inspectFixed'), false);
    const blocked = await toggle(window, 'oucl.fixed-pack-preview', true);
    assert.equal(blocked.error, 'draining');
    await run("window.dispatchEvent(new Event('focus'))");
    assert.equal(await waitForEntry(false), true);
    const disabled = await run('window.oucl.inspectFixedPack(crypto.randomUUID())');
    assert.equal(disabled.ok, false);
    assert.equal(disabled.error.code, 'UNAVAILABLE');
    assert.equal(chooserCalls, 1);
    finishSelection({ canceled: false, filePaths: ['late.mrpack'] });
    for (let attempt = 0; ; attempt++) {
      const enabled = await toggle(window, 'oucl.fixed-pack-preview', true);
      if (enabled.ok) break;
      assert.equal(enabled.error, 'draining');
      assert.ok(attempt < 50);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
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

async function until(window, expression) {
  const ready = await window.webContents.executeJavaScript(`(async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (${expression}) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return false;
  })()`);
  assert.ok(ready, expression);
}

async function verifyOfflineAccount(window) {
  const run = script => window.webContents.executeJavaScript(script);
  const gameName = '.account-form label:nth-of-type(2) input';
  const edit = (selector, value) => run(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const fieldState = () => run(`(() => {
    const field = document.querySelector(${JSON.stringify(gameName)});
    const descriptions = (field.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map(id => {
      const description = document.getElementById(id);
      return description?.getClientRects().length ? description.textContent : null;
    });
    return { invalid: field.getAttribute('aria-invalid') === 'true', descriptions,
      feedback: field.form.querySelector('[role=status]')?.textContent,
      disabled: field.form.querySelector('button[type=submit]').disabled };
  })()`);
  await run("document.querySelector('.account-chooser .text-button').click()");
  await until(window, "document.querySelector('.account-form')");
  const hint = '请输入 3–16 位英文字母、数字或下划线，例如 Player_1。';
  const feedback = '游戏名格式无效，请按示例修改。';
  const valid = { invalid: false, descriptions: [hint], feedback: '', disabled: false };
  assert.deepEqual(await fieldState(), { ...valid, disabled: true }, 'Empty game name');
  await edit('.account-form label:first-of-type input', offlineProfile.displayName);
  for (const invalidName of ['方块玩家', 'Ab']) {
    await edit(gameName, invalidName);
    assert.deepEqual(await fieldState(), { invalid: true, descriptions: [hint, feedback], feedback, disabled: true }, invalidName);
    await edit(gameName, offlineProfile.gameName);
    assert.deepEqual(await fieldState(), valid, 'Corrected game name');
  }
  await run("document.querySelector('.account-form button[type=submit]').click()");
  const option = JSON.stringify(`${offlineProfile.displayName} · ${offlineProfile.gameName}`);
  await until(window, `!document.querySelector('.account-form') && document.querySelector('.account-chooser select').selectedOptions[0]?.textContent === ${option}`);
  const accounts = await run('window.oucl.listAccounts()');
  assert.equal(accounts.ok, true);
  assert.equal(accounts.data.items.length, 1);
  const [account] = accounts.data.items;
  assert.equal(account.displayName, offlineProfile.displayName);
  assert.equal(account.gameName, offlineProfile.gameName);
  assert.equal('uuid' in account, false);
}

async function verifyWorkbench(window) {
  const run = script => window.webContents.executeJavaScript(script);
  assert.ok((await toggle(window, 'oucl.campus-notice', true)).ok);
  assert.ok((await toggle(window, 'oucl.campus-workbench', true)).ok);
  const placement = { theme: 'oucl.campus-workbench.blue', workbench: 'oucl.campus-workbench.campus', pages: { home: 'oucl.campus-notice.home' } };
  await run("window.dispatchEvent(new Event('focus'))");
  await until(window, "document.querySelector('[data-page=campus-notice]')");
  await run(`(() => {
    const field = document.querySelector('.install-confirm input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Workbench smoke draft');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    window.smokeInstallField = field;
    document.querySelector('.top-nav button[data-page=settings]').click();
  })()`);
  await until(window, "document.querySelector('.plugin-settings select[aria-label=工作台]')");
  await run(`(() => {
    const select = document.querySelector('.plugin-settings select[aria-label=工作台]');
    select.value = 'oucl.campus-workbench.campus';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(window, "document.querySelector('.campus-topbar')");
  assert.ok((await plugins(window, { kind: 'appearance', appearance: placement })).ok);
  await run(`window.dispatchEvent(new Event('focus')); document.querySelector('.top-nav button[data-page=home]').click()`);
  await until(window, "document.querySelector('.campus-home')?.getClientRects().length && getComputedStyle(document.documentElement).getPropertyValue('--green') === '#166b68'");
  assert.equal(await run("document.querySelector('.campus-home .account-chooser select').selectedOptions[0].textContent.includes('OUCL_Smoke')"), true);
  assert.equal(await run("document.querySelector('.campus-home .announcement-shortcut') !== null && document.querySelector('.campus-home .campus-notice') !== null"), true);
  await run("document.querySelector('.top-nav button[data-page=downloads]').click()");
  assert.equal(await run("document.querySelector('.install-confirm input') === window.smokeInstallField && window.smokeInstallField.value === 'Workbench smoke draft'"), true);
  await run("document.querySelector('[data-plugin-recovery]').click()");
  await until(window, "!document.querySelector('.campus-topbar')");
  assert.ok((await plugins(window, { kind: 'appearance', appearance: placement })).ok);
  await run("window.dispatchEvent(new Event('focus'))");
  await until(window, "document.querySelector('.campus-topbar')");
  assert.ok((await toggle(window, 'oucl.campus-workbench', false)).ok);
  await run("window.dispatchEvent(new Event('focus'))");
  await until(window, "!document.querySelector('.campus-topbar')");
  assert.ok((await toggle(window, 'oucl.campus-workbench', true)).ok);
  assert.ok((await plugins(window, { kind: 'restore' })).ok);
  await run("window.dispatchEvent(new Event('focus'))");
  await until(window, "!document.querySelector('.campus-topbar') && !document.querySelector('[data-plugin-recovery]')");
}

async function choosePath(window, file, method) {
  const original = dialog.showOpenDialog;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  try {
    const reply = await window.webContents.executeJavaScript(`window.oucl[${JSON.stringify(method)}](crypto.randomUUID())`);
    assert.ok(reply.ok, JSON.stringify(reply));
    return reply.data;
  } finally { dialog.showOpenDialog = original; }
}

async function taskResult(window, taskId) {
  const terminal = ['completed', 'cancelled', 'failed', 'needsRecovery'];
  const end = Date.now() + 17500;
  do {
    const reply = await window.webContents.executeJavaScript(`window.oucl.getTask(${JSON.stringify(taskId)})`);
    if (reply.ok && terminal.includes(reply.data.snapshot.state)) {
      assert.equal(reply.data.snapshot.state, 'completed', JSON.stringify(reply));
      return reply.data;
    }
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (Date.now() < end);
  throw new Error('Task did not settle: ' + taskId);
}

async function verifyHomeLaunch(window, instance, accountId) {
  const contents = window.webContents;
  const run = script => contents.executeJavaScript(script);
  const controls = { launch: '.launch-controls > .primary', account: '.account-chooser select', settings: '.version-settings-toggle' };
  const launchButton = `document.querySelector(${JSON.stringify(controls.launch)})`;
  const settingsButton = `document.querySelector(${JSON.stringify(controls.settings)})`;
  const homeTab = "document.querySelector('.top-nav [data-page=home]')";
  await run(`${homeTab}.click(); document.dispatchEvent(new Event('visibilitychange'))`);
  await until(window, `${launchButton} && !${launchButton}.disabled && ${settingsButton}`);
  assert.equal(await run("document.querySelector('.selected-instance h3').textContent"), instance.displayName);
  assert.equal(await run(`document.querySelector(${JSON.stringify(controls.account)}).value`), accountId);

  window.focus();
  contents.focus();
  async function press(keyCode) {
    contents.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Enter') contents.sendInputEvent({ type: 'char', keyCode });
    contents.sendInputEvent({ type: 'keyUp', keyCode });
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  }

  for (const [width, height] of [[1180, 820], [720, 520]]) {
    const narrow = width === 720;
    window.setSize(width, height);
    await until(window, `matchMedia('(max-width: 740px)').matches === ${narrow}`);
    await run('scrollTo(0, 0)');
    if (narrow) {
      assert.equal(await run(`(() => {
        const headerBottom = document.querySelector('.topbar').getBoundingClientRect().bottom;
        return ['.launch-instance strong', '.player-name h2', ${JSON.stringify(controls.launch)}].every(selector => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          return box && box.height > 0 && box.top >= headerBottom && box.bottom <= innerHeight;
        });
      })()`), true, 'The selected instance, account and launch button are on the first screen');
      assert.equal(await run("document.querySelector('.launch-instance strong').textContent"), instance.displayName);
    }
    await run(`${homeTab}.focus({ preventScroll: true })`);
    const visited = new Set();
    for (let step = 0; step < 30 && visited.size < 3; step++) {
      await press('Tab');
      const control = await run(`Object.entries(${JSON.stringify(controls)}).find(([, selector]) => document.activeElement.matches(selector))?.[0]`);
      if (control) visited.add(control);
      if (control === 'settings') {
        await press('Enter');
        await until(window, `${settingsButton}.getAttribute('aria-expanded') === 'true'`);
        await press('Enter');
        await until(window, `${settingsButton}.getAttribute('aria-expanded') === 'false'`);
      }
    }
    assert.equal(visited.size, 3, `Tab reaches the home controls at ${width} × ${height}`);
    if (narrow) assert.deepEqual([...visited], ['launch', 'account', 'settings']);
  }

  await run(`${launchButton}.focus()`);
  await press('Enter');
  const launchTask = "(await window.oucl.listTasks({ limit: 20 })).data?.items.find(item => item.kind === 'launch')";
  await until(window, launchTask);
  console.log('SMOKE_STANDARD_HOME_LAYOUT_AND_KEYBOARD_PASS');
  return run(`(async () => (${launchTask}).taskId)()`);
}

async function verifyVanilla(window) {
  const run = script => window.webContents.executeJavaScript(script);
  const choose = dialog.showOpenDialog;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.OUCL_SMOKE_GAMES] });
  try {
    await run("document.querySelector('.top-nav button[data-page=settings]').click()");
    await until(window, "document.querySelector('.root-settings button:enabled')?.getClientRects().length");
    await run("document.querySelector('.root-settings button:enabled').click()");
    await until(window, "document.querySelector('.registered-root')");
  } finally { dialog.showOpenDialog = choose; }
  const root = (await run('window.oucl.listRoots()')).data.items[0];
  assert.equal(root.available, true);
  console.log('SMOKE_GAME_DIRECTORY_PASS', edition.id);
  const java = await choosePath(window, process.env.OUCL_SMOKE_JAVA, 'chooseJava');
  assert.ok(java);
  const accountId = (await run('window.oucl.listAccounts()')).data.items[0].accountId;
  const requestId = randomUUID();
  const create = `window.oucl.createInstance(${JSON.stringify(requestId)}, ${JSON.stringify({
    rootId: root.rootId, mcVersionId: '1.20.1', displayName: 'Offline smoke instance', isolation: 'on',
  })})`;
  let install = await run(create);
  if (!install.ok && install.error.code === 'TIMEOUT' && install.error.retryable) {
    // The first call may already have reserved an instance. Recover its receipt with the same request.
    assert.equal(install.requestId, requestId);
    console.log('SMOKE_CREATE_INSTANCE_TIMEOUT_RETRY_ONCE');
    install = await run(create);
  }
  assert.ok(install.ok, JSON.stringify(install));
  assert.equal(install.requestId, requestId);
  const { instanceId } = (await taskResult(window, install.data.taskId)).result;
  const listed = await run(`window.oucl.listInstances({ rootId: ${JSON.stringify(root.rootId)}, limit: 5 })`);
  const instance = listed.data.items.find(item => item.instanceId === instanceId);
  assert.equal(instance.state, 'ready');
  minecraft.blockNetwork();
  const inspect = `window.oucl.checkInstanceIntegrity(${JSON.stringify({ rootId: root.rootId, instanceId, expectedRevision: instance.revision })})`;
  const report = await run(inspect);
  assert.ok(report.ok, JSON.stringify(report));
  assert.equal(report.data.instanceId, instanceId);
  assert.ok(report.data.checked > 0);
  assert.deepEqual(report.data.findings, []);
  let launchTaskId;
  if (edition.id === 'standard') launchTaskId = await verifyHomeLaunch(window, instance, accountId);
  else {
    const launch = await run(`window.oucl.launchGame(crypto.randomUUID(), ${JSON.stringify({
      instanceId, accountId, expectedRevision: instance.revision,
    })})`);
    assert.ok(launch.ok, JSON.stringify(launch));
    launchTaskId = launch.data.taskId;
  }
  const { sessionId } = (await taskResult(window, launchTaskId)).result;
  const running = await run(`window.oucl.getSession(${JSON.stringify(sessionId)})`);
  assert.equal(running.data.state, 'running');
  const occupied = await run(inspect);
  assert.equal(occupied.error?.code, 'INSTANCE_BUSY', JSON.stringify(occupied));
  console.log('SMOKE_' + edition.id.toUpperCase() + '_OFFLINE_INTEGRITY_PASS', report.data.checked);
  const stop = await run(`window.oucl.stopGame(crypto.randomUUID(), ${JSON.stringify({ sessionId, mode: 'force', confirmed: true })})`);
  assert.ok(stop.ok, JSON.stringify(stop));
  await taskResult(window, stop.data.taskId);
  const exited = await run(`window.oucl.getSession(${JSON.stringify(sessionId)})`);
  assert.equal(exited.data.state, 'exited');
  await run("document.querySelector('.top-nav [data-page=downloads]').click()");
  await until(window, "document.querySelector('[data-task-center] .section-heading button:enabled')?.getClientRects().length");
  await run("document.querySelector('[data-task-center] .section-heading button').click()");
  const task = `document.querySelector(` + JSON.stringify(`.install-task[data-task-id="${install.data.taskId}"]`) + `)`;
  // Instance summaries and task history are independent page reads.
  await until(window, task);
  await until(window, `document.querySelector('.instance-item[data-instance-id="${instanceId}"]')`);
  if (campus) {
    const placement = { theme: null, workbench: 'oucl.campus-workbench.campus', pages: {} };
    assert.ok((await plugins(window, { kind: 'appearance', appearance: placement })).ok);
    await run("window.dispatchEvent(new Event('focus'))");
    await until(window, "document.querySelector('.campus-topbar')");
    assert.equal(await run('Boolean(' + task + ')'), true);
    assert.equal(await run("document.querySelector('.instance-item[aria-pressed=true]').dataset.instanceId"), instanceId);
    await run("document.querySelector('[data-plugin-recovery]').click()");
    await until(window, "!document.querySelector('.campus-topbar') && " + task);
  }
  console.log('SMOKE_COMPLETED_TASK_AND_INSTANCE_PASS', edition.id);
  await require('./smoke-task-center.cjs')(window, instanceId, until);
  assert.equal(minecraft.deniedRequests(), 0);
  if (process.env.OUCL_SMOKE_PORTABLE) await seedSave({ rootId: root.rootId, instanceId });
  await writeFile(path.join(process.env.OUCL_SMOKE_PROFILE, 'smoke-game.json'), JSON.stringify({
    rootId: root.rootId, instanceId, accountId, taskId: install.data.taskId, sessionId,
  }));
  console.log('SMOKE_' + edition.id.toUpperCase() + '_OFFLINE_VANILLA_PASS');
}

async function verifyRestart(window) {
  const result = await window.webContents.executeJavaScript(`(async () => {
    const accounts = await window.oucl.listAccounts();
    return {
      accounts,
      tools: !!document.querySelector('[data-page=tools]'),
      fixedPack: !!document.querySelector('[data-plugin="oucl.fixed-pack-preview"]'),
    };
  })()`);
  assert.equal(result.accounts.data.items[0].displayName, offlineProfile.displayName);
  assert.equal(result.accounts.data.items[0].gameName, offlineProfile.gameName);
  assert.equal(result.tools, fullEdition);
  assert.equal(result.fixedPack, false);
  assert.equal(channels.has('packs:inspectFixed'), false);
  if (process.env.OUCL_SMOKE_JAVA) {
    const persisted = JSON.parse(await readFile(path.join(process.env.OUCL_SMOKE_PROFILE, 'smoke-game.json'), 'utf8'));
    const visible = await window.webContents.executeJavaScript(`(async () => {
      const record = ${JSON.stringify(persisted)};
      const [instances, task, session] = await Promise.all([
        window.oucl.listInstances({ rootId: record.rootId, limit: 10 }), window.oucl.getTask(record.taskId), window.oucl.getSession(record.sessionId),
      ]);
      return { instance: instances.data.items[0], task: task.data.snapshot, session: session.data };
    })()`);
    assert.equal(result.accounts.data.items[0].accountId, persisted.accountId);
    assert.equal(visible.instance.instanceId, persisted.instanceId);
    assert.equal(visible.task.state, 'completed');
    assert.equal(visible.session.state, 'exited');
    if (process.env.OUCL_SMOKE_PORTABLE) {
      await verifySave(window, persisted);
      minecraft.blockNetwork();
      const run = script => window.webContents.executeJavaScript(script);
      const launch = await run(`window.oucl.launchGame(crypto.randomUUID(), ${JSON.stringify({
        instanceId: persisted.instanceId, accountId: persisted.accountId, expectedRevision: visible.instance.revision,
      })})`);
      assert.ok(launch.ok, JSON.stringify(launch));
      const { sessionId } = (await taskResult(window, launch.data.taskId)).result;
      await verifyGameReadSave(persisted);
      const stop = await run(`window.oucl.stopGame(crypto.randomUUID(), ${JSON.stringify({ sessionId, mode: 'force', confirmed: true })})`);
      assert.ok(stop.ok, JSON.stringify(stop));
      await taskResult(window, stop.data.taskId);
      assert.equal(minecraft.deniedRequests(), 0);
      console.log('SMOKE_PORTABLE_RELOCATION_RESTART_PASS');
    }
  }
  console.log('SMOKE_' + edition.id.toUpperCase() + '_PROFILE_RESTART_PASS');
  clearTimeout(timeout);
  window.destroy();
  app.quit();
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
    if (selection) {
      await selection.verify(window, until);
      console.log('SMOKE_LAUNCH_SELECTION_PASS', process.env.OUCL_SMOKE_SELECTION);
      clearTimeout(timeout);
      app.quit();
      return;
    }
    const expectedKeys = JSON.parse(process.env.OUCL_SMOKE_BRIDGE_KEYS);
    assert.ok(expectedKeys.includes('handshake'));
    assert.deepEqual([...renderer.bridgeKeys].sort(), expectedKeys.sort());
    assert.ok(renderer.nodeAbsent);
    assert.equal(renderer.result.ok, true);
    await verifyRegistrations(window, renderer.result);
    const expectedName = campus ? 'OUCL' : 'KnitCraftLauncher';
    assert.equal(app.getName(), expectedName);
    assert.equal(await window.webContents.executeJavaScript('document.title'), expectedName);
    assert.equal(renderer.bridgeKeys.includes('saveForumDraft'), campus);
    assert.equal(renderer.bridgeKeys.includes('distributionSources'), campus);
    assert.equal(await window.webContents.executeJavaScript("Boolean(document.querySelector('[data-page=announcements]'))"), campus);
    if (relocate) {
      await verifyRelocation(window, until);
      console.log('SMOKE_PORTABLE_RELOCATION_PASS');
      clearTimeout(timeout);
      window.destroy();
      app.quit();
      return;
    }
    if (webImport) {
      assert.ok(offlineCatalog && edition.id === 'standard');
      await require('./smoke-web-import.cjs')(window, toggle, minecraft, taskResult);
      clearTimeout(timeout);
      window.destroy();
      app.quit();
      return;
    }
    if (restart) return await verifyRestart(window);
    const essential = await toggle(window, 'oucl.profiles', false);
    assert.equal(essential.error, 'required');
    if (fullEdition) {
      const modErrors = await window.webContents.executeJavaScript(`(async () => {
        const id = crypto.randomUUID();
        return [await window.oucl.listMods(id, { instanceId: '../private', expectedRevision: 1 }),
          await window.oucl.checkMods(id, { instanceId: id, expectedRevision: 1 }), await window.oucl.modReport(id),
          await window.oucl.planMod(id, { instanceId: id, expectedRevision: 1, root: { projectId: 'RootProj', versionId: 'RootVer1', fileId: 'a'.repeat(40) }, selections: {} }),
          await window.oucl.getModPlan(id), await window.oucl.cancelModPlan(id, { planRequestId: id, planId: 'a'.repeat(64) })];
      })()`);
      assert.deepEqual(modErrors.map(reply => reply.ok ? 'unexpected-success' : reply.error.code), ['INVALID_ARGUMENT', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE', 'ROOT_UNAVAILABLE']);
      const providers = await window.webContents.executeJavaScript(`(async () => {
        const account = await window.oucl.onlineAccounts({ kind: 'list' });
        const signIn = await window.oucl.onlineAccounts({ kind: 'beginMicrosoft' });
        return { account, signIn };
      })()`);
      assert.equal(providers.account.data.microsoftConfigured, false);
      assert.equal(providers.signIn.error, 'UNCONFIGURED');
      assert.ok((await toggle(window, 'oucl.modrinth-search', false)).ok);
      assert.equal(channels.has('resources:search'), false);
      assert.equal(channels.has('resources:library'), true);
      assert.ok((await toggle(window, 'oucl.modrinth-search', true)).ok);
    }
    if (campus) {
      const disabledPreview = await window.webContents.executeJavaScript('window.oucl.distributionSources()');
      assert.equal(disabledPreview.error.code, 'UNAVAILABLE');
      const execution = await toggle(window, 'oucl.distribution-execution', true);
      assert.equal(execution.error, 'missing');
      assert.ok((await toggle(window, 'oucl.distribution-preview', true)).ok);
      const preview = await window.webContents.executeJavaScript('window.oucl.distributionSources()');
      assert.ok(preview.ok);
      assert.deepEqual(preview.data.sources, []);
      assert.ok((await toggle(window, 'oucl.distribution-preview', false)).ok);
      assert.ok((await toggle(window, 'oucl.forum', false)).ok);
      assert.equal(channels.has('desktop:deleteDraft'), false);
      assert.ok((await toggle(window, 'oucl.forum', true)).ok);
    }
    await verifyOfflineAccount(window);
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
    assert.deepEqual(confirmation.loaderChoices, fullEdition ? ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'] : ['vanilla']);
    console.log('SMOKE_BRIDGE_AND_ISOLATION_PASS');
    await window.webContents.executeJavaScript(`window.open('https://example.com/')`);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    await new Promise(resolve => setTimeout(resolve, 500));
    const frame = await window.webContents.capturePage({ x: 0, y: 0, width: 1000, height: 680 });
    const directory = path.resolve(process.env.OUCL_SMOKE_REPORT_DIRECTORY ?? 'docs/validation/DOWNLOADS-mod/electron');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'window.png'), frame.toPNG());
    const pages = { home: '.character-card', downloads: '.download-tabs',
      ...(campus ? { announcements: '.forum-view' } : {}),
      ...(fullEdition ? { tools: '.feature-center-tabs' } : {}), settings: '.settings-grid' };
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
    const pageScreenshots = {};
    for (const name of Object.keys(pages)) {
      await openPage(name);
      const { png, ...evidence } = await capturePageEvidence(window.webContents, name, pages[name], pageScreenshots);
      const file = `${name === 'announcements' ? 'forum' : name}.png`;
      await writeFile(path.join(directory, file), png);
      pageScreenshots[name] = { file, ...evidence };
      const overflow = await window.webContents.executeJavaScript('document.documentElement.scrollWidth > innerWidth'); assert.equal(overflow, false, name);
    }
    console.log('SMOKE_PAGE_EVIDENCE_PASS', edition.id);
    if (campus) await verifyWorkbench(window);
    if (fullEdition) {
      await verifyFixedPack(window);
      assert.ok((await toggle(window, 'oucl.fixed-pack-preview', false)).ok);
    }
    assert.ok((await toggle(window, 'oucl.java-download', false)).ok);
    const restoreMultiplayer = await verifyMultiplayer(window, edition, channels, toggle, until);
    if (process.env.OUCL_SMOKE_JAVA) await verifyVanilla(window);
    await restoreMultiplayer?.();
    const settings = await window.webContents.executeJavaScript(`(async()=>{
      const old = await window.oucl.getSettings(); const changed = await window.oucl.updateSettings(crypto.randomUUID(), {expectedRevision:old.data.revision,patch:{memoryMiB:1024,isolationDefault:false}});
      const stale = await window.oucl.updateSettings(crypto.randomUUID(), {expectedRevision:old.data.revision,patch:{memoryMiB:2048}});
      return {changed, stale, actual:await window.oucl.getSettings()};
    })()`);
    assert.equal(settings.changed.ok,true); assert.equal(settings.stale.error.code,'REVISION_CONFLICT'); assert.equal(settings.actual.data.memoryMiB,1024);
    window.setSize(720, 520); await openPage('home');
    await until(window, "matchMedia('(max-width: 740px)').matches");
    const smallWindow = await capturePageEvidence(window.webContents, 'home', pages.home, {});
    assert.equal(await window.webContents.executeJavaScript('document.documentElement.scrollWidth > innerWidth'),false);
    await writeFile(path.join(directory, 'small-window.png'), smallWindow.png);
    const report = {
      timestamp: new Date().toISOString(), status: 'PASS', electron: process.versions.electron, node: process.versions.node,
      contextIsolation: prefs.contextIsolation, sandbox: prefs.sandbox, nodeIntegration: prefs.nodeIntegration,
      bridgeMethods: renderer.bridgeKeys, rendererHasNoNode: renderer.nodeAbsent, handshake: 'PASS', businessCapabilities: renderer.result.data.capabilities, popupDenied: true,
      edition: edition.id, installedIpcMatchesManifests: true, modBridgeSchemaAndRootChecks: fullEdition, fixedPackPluginLifecycle: fullEdition, workbenchSwitch: campus,
      actualOfflineAccountDomCreation: true, accountUuidNotExposed: true, javaChooserOperated: false,
      rootsList: 'PASS', directoryButtonRendered: true, nativePickerSelected: false,
      officialCatalogLoaded: !offlineCatalog, localCatalogFixture: offlineCatalog, visibleCatalogItems: catalog.count, firstCatalogVersion: catalog.first,
      offlineFixtureLaunchAndStop: !!process.env.OUCL_SMOKE_JAVA, versionSelectionRendered: confirmation.selected, loaderChoices: confirmation.loaderChoices, installationBlockedWithoutRoot: confirmation.disabledWithoutRoot,
      pagesRendered: Object.keys(pages), pageScreenshots, smallWindowNoHorizontalOverflow: true, settingsSaveAndConflict: true,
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
  require(path.join(process.env.OUCL_SMOKE_BUILD_ROOT, 'main/index.cjs'));
})();


