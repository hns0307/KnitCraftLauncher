// Verify the exact standalone file, with no preload or real user profile.
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const electron = require('electron');

async function start() {
  const profile = await mkdtemp(path.join(tmpdir(), 'knit-preview-'));
  const env = { ...process.env, KNIT_PREVIEW_PROFILE: profile, KNIT_PREVIEW_FILE: path.resolve(process.argv[2] ?? '_tmp_workspace-preview.html') };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const flags = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
    const result = spawnSync(electron, [...flags, path.resolve(process.argv[1])], { stdio: 'inherit', env, timeout: 100000, windowsHide: true });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function audit() {
  const { app, BrowserWindow } = electron;
  const profile = process.env.KNIT_PREVIEW_PROFILE;
  const output = process.env.OUCL_SMOKE_REPORT_DIRECTORY;
  assert.ok(profile && path.basename(profile).startsWith('knit-preview-'));
  app.setPath('userData', profile);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-background-networking');
  const timeout = setTimeout(() => { console.error('PREVIEW_TIMEOUT'); app.exit(1); }, 90000);
  await app.whenReady();
  if (output) await mkdir(output, { recursive: true });
  const win = new BrowserWindow({ width: 1180, height: 820, useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  const contents = win.webContents;
  const failures = [];
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (detail, callback) => {
    failures.push('external request: ' + detail.resourceType); callback({ cancel: true });
  });
  contents.on('console-message', detail => {
    if (detail.level === 'error') { failures.push(detail.message.slice(0, 250)); console.error(failures.at(-1)); }
  });
  const run = code => contents.executeJavaScript(code);
  const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const wait = async condition => {
    assert.ok(await run(`(async () => {
      const until = Date.now() + 8500;
      do {
        if (${condition}) return true;
        await new Promise(resolve => setTimeout(resolve, 40));
      } while (Date.now() < until);
      return false;
    })()`), condition);
  };
  const click = async selector => {
    await wait(`${find(selector)}?.checkVisibility() && !${find(selector)}.disabled`);
    await run(find(selector) + '.click()');
  };
  const change = async (selector, value) => {
    await wait(find(selector) + '?.checkVisibility()');
    await run(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    })()`);
  };
  const capture = async name => {
    if (!output) return;
    await run('document.fonts.ready.then(() => new Promise(resolve => setTimeout(resolve, 200)))');
    const image = await contents.capturePage();
    assert.ok(image.getSize().width >= 720 && image.getSize().height >= 520, 'Rendered viewport: ' + name);
    await writeFile(path.join(output, 'preview-' + name + '.png'), image.toPNG());
  };
  const loaded = () => wait("document.querySelector('[data-status=connected]') && !document.querySelector('.sidebar-toggle')?.disabled");
  const scene = async name => {
    const done = once(contents, 'did-finish-load');
    await change('#preview-scene', name);
    await done; await loaded();
    assert.equal(await run("document.querySelector('#preview-scene').value"), name);
  };
  try {
    await win.loadFile(process.env.KNIT_PREVIEW_FILE);
    win.show(); win.focus(); contents.focus();
    win.setContentSize(1180, 820);
    await wait('innerWidth === 1180 && innerHeight === 820');
    await loaded();
    await wait("document.querySelectorAll('.instance-item').length === 3 && document.querySelector('.launch-controls > .primary:enabled')");
    assert.ok(await run("typeof require === 'undefined' && typeof process === 'undefined'"));
    assert.equal(await run("document.body.scrollWidth > innerWidth || document.body.scrollHeight > innerHeight"), false);
    await wait("document.querySelector('.launch-instance p')?.textContent.includes('Fabric') && !document.querySelector('.task-pill')");
    await capture('home');
    await click('[commandfor=preview-help]');
    await wait("document.querySelector('#preview-help[open]')");
    await click('#preview-help button');
    await click('.theme-shortcut');
    await click('.palette-button:nth-child(3)');
    await wait("document.documentElement.dataset.theme === 'night'");
    await click('.theme-actions button:first-child');
    await wait("document.querySelector('.appearance-settings [role=status]')?.textContent.includes('已保存')");
    await scene('retry');
    await wait("document.documentElement.dataset.theme === 'night'");
    await click('.launch-controls > .primary');
    await wait("document.querySelector('.launch-controls [role=alert]')");
    await click('.launch-controls > .primary');
    await wait("document.querySelector('[data-game-state=running]')");
    await capture('session');
    await click('.force-confirm input');
    await click('.launch-controls button:not(.primary)');
    await wait("document.querySelector('[data-game-state=exited]')");
    console.log('PREVIEW_RETRY_AND_STOP_PASS');
    await scene('progress');
    await click('[data-page=tasks]');
    await wait("document.querySelector('[data-task-state=running]') && document.querySelector('[data-task-state=needsRecovery]')");
    await capture('progress');
    await click('.task-filters button:nth-child(3)');
    await wait("document.querySelector('.task-record:not([hidden]) [data-task-state=needsRecovery]')");
    console.log('PREVIEW_FILTER_PASS');
    await scene('empty');
    await wait("document.querySelector('.first-run-steps')");
    await click('.selected-instance .empty-state button');
    await click('.root-settings button');
    await wait("document.querySelector('.registered-root')");
    await click('[data-page=downloads]');
    await click('.version-select');
    await change('.install-confirm input', '单文件演示');
    await click('.install-confirm .primary');
    await wait("document.querySelector('[data-task-state=running]')");
    await click('[data-task-state=running] .task-heading button');
    await wait("document.querySelector('[data-task-state=cancelled]')");
    await click('.install-confirm .primary');
    await wait("document.querySelector('.instance-item strong')?.textContent === '单文件演示'");
    console.log('PREVIEW_EMPTY_INSTALL_CANCEL_RETRY_PASS');
    await click('.web-import');
    await click('.web-library summary');
    await click('.web-library .web-controls input + button');
    await wait("document.querySelector('.web-library [data-task-state=running]')");
    await capture('web');
    await wait("document.querySelector('.web-library [data-task-state=completed]')");
    await wait("document.querySelectorAll('.instance-item').length === 2");
    console.log('PREVIEW_WEB_IMPORT_PASS');
    const reset = once(contents, 'did-finish-load');
    await click('#preview-reset'); await reset; await loaded();
    await wait("document.querySelectorAll('.instance-item').length === 3 && document.documentElement.dataset.theme === 'forest'");
    assert.deepEqual(failures, []);
    clearTimeout(timeout);
    win.destroy();
    console.log('PREVIEW_STANDALONE_PASS', process.platform, process.versions.electron);
    app.quit();
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) await capture('failure').catch(() => {});
    app.exit(1);
  }
}

if (typeof electron === 'string') void start();
else void audit().catch(error => { console.error(error); electron.app.exit(1); });
