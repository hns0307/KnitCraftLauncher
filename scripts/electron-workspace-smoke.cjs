const { app, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');

const profile = process.env.OUCL_SMOKE_PROFILE;
const stage = process.env.KNIT_WORKSPACE_TEST;
const output = process.env.OUCL_SMOKE_REPORT_DIRECTORY;
const initial = stage === 'initial';
const themes = ['forest', 'sky', 'night', 'sand'];
assert.ok(profile && path.basename(profile).startsWith('knit-workspace-'));
assert.ok(initial || themes.includes(stage));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
globalThis.fetch = require('./minecraft-smoke-fixture.cjs')().fetch;
require('./electron-network-fixture.cjs')(globalThis.fetch);

// Same boundary as the selection smoke. Profiles, preferences, handshake,
// capability gating and bridge validation remain real. No actual game is run.
const games = ['山谷生存', '红石工坊', '云端旅行'].map((displayName, i) => ({
  instanceId: '00000000-0000-4000-8000-00000000000' + (i + 2), displayName,
  mcVersionId: ['1.20.1', '1.21.1', '1.18.2'][i], isolation: 'on', state: 'ready', revision: 1,
}));
const records = ['completed', 'cancelled', ...(stage === 'sand' ? ['needsRecovery'] : [])].map((state, i) => ({
  taskId: '00000000-0000-4000-8000-00000000001' + i, kind: 'download', state, stage: state, revision: 3, bytesDone: 0,
}));
const loaderGate = Promise.withResolvers();
const loaderRequested = Promise.withResolvers();
let loaderReads = 0;
let launches = 0;
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, original) => {
  const items = !initial && {
    'roots:list': [{ rootId: '00000000-0000-4000-8000-000000000001', label: '游戏目录 1', available: true }],
    'instances:list': games,
    'task-targets:listForInstance': [],
  }[channel];
  if (!initial && channel === 'tasks:list') return handle(channel, (_event, { requestId, payload }) => ({
    contractVersion: 1, requestId, ok: true,
    data: { items: records.filter(task => !payload.state || task.state === payload.state) },
  }));
  if (!initial && channel === 'instances.v2:list') return handle(channel, async (_event, { requestId }) => {
    const attempt = ++loaderReads;
    loaderRequested.resolve();
    if (stage === 'sky') await loaderGate.promise;
    if (stage === 'night' && attempt === 1) return { contractVersion: 2, requestId, ok: false,
      error: { code: 'UNAVAILABLE', category: 'system', messageKey: 'unavailable', retryable: true, traceId: randomUUID() } };
    const items = games.map(({ mcVersionId, ...game }, index) => ({
      ...game, minecraftVersion: mcVersionId, loader: index === 0 ? { kind: 'fabric', version: '0.16.14' } : { kind: 'vanilla' },
    }));
    return { contractVersion: 2, requestId, ok: true, data: { items } };
  });
  if (items) return handle(channel, (_event, { requestId }) => ({ contractVersion: 1, requestId, ok: true, data: { items } }));
  if (channel === 'game:launch') return handle(channel, (_event, { requestId, payload }) => {
    assert.equal(payload.instanceId, games[0].instanceId);
    launches++;
    return { contractVersion: 1, requestId, ok: false,
      error: { code: 'UNAVAILABLE', category: 'system', messageKey: 'unavailable', retryable: true, traceId: randomUUID() } };
  });
  return handle(channel, original);
};

async function audit(window) {
  const contents = window.webContents;
  const run = code => contents.executeJavaScript(code);
  const prefs = contents.getLastWebPreferences();
  assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && prefs.webSecurity);
  const wait = async expression => {
    const ok = await run(`(async () => {
      const end = Date.now() + 6200;
      while (Date.now() < end) {
        if (${expression}) return true;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      return false;
    })()`);
    assert.ok(ok, expression);
  };
  const paint = () => run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const find = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const click = async selector => {
    await wait(`${find(selector)}?.getClientRects().length && !${find(selector)}.disabled`);
    await run(find(selector) + '.click()');
    await paint();
  };
  const page = async name => {
    await click(`button[data-page="${name}"]`);
    await wait(`document.querySelector('.app-shell').dataset.route === '${name}'`);
  };
  const resize = async (w, h) => {
    window.setContentSize(w, h);
    await wait(`innerWidth === ${w} && innerHeight === ${h}`);
    await paint();
  };
  const shot = async name => {
    await run('document.fonts.ready.then(() => true)');
    // Hidden/plugin-owned animation timelines can stay paused after navigation.
    await run(`Promise.race([
      Promise.allSettled(document.getAnimations()
        .filter(item => item.playState === 'running' && item.effect?.getTiming().iterations === 1)
        .map(item => item.finished)),
      new Promise(resolve => setTimeout(resolve, 450)),
    ]).then(() => true)`);
    await paint();
    if (!output) return;
    const image = await contents.capturePage();
    assert.ok(!image.isEmpty());
    await writeFile(path.join(output, stage + '-' + name + '.png'), image.toPNG());
  };
  const press = async (keyCode, modifiers = []) => {
    contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode === 'Enter') contents.sendInputEvent({ type: 'char', keyCode });
    contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await paint();
  };
  const edit = async (selector, value) => {
    await run(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await paint();
  };
  const overflow = async name => {
    const bad = await run(`[document.documentElement, ...document.querySelectorAll('main,.sidebar,.topbar,.page-heading,.tabs,.panel,.card,.home-deck,.launch-banner,.settings-grid,.theme-presets')]
      .filter(el => el.checkVisibility() && el.getClientRects().length && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.className, el.scrollWidth, el.clientWidth])`);
    assert.deepEqual(bad, [], name);
  };

  // Resolve color-mix() in Chromium. Sample only opaque controls and solid surfaces.
  const textContrast = async selectors => {
    const ratios = await run(`(() => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      function luminance(color) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        if (a !== 255) return null;
        const linear = x => x <= 10 ? x / 3294.6 : ((x / 255 + .055) / 1.055) ** 2.4;
        return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
      }
      return ${JSON.stringify(selectors)}.map(selector => {
        const el = document.querySelector(selector);
        if (!el?.checkVisibility()) throw new Error('Missing contrast sample ' + selector);
        const fg = luminance(getComputedStyle(el).color);
        let bg = null;
        for (let node = el; node && bg === null; node = node.parentElement) {
          bg = luminance(getComputedStyle(node).backgroundColor);
        }
        if (fg === null || bg === null) throw new Error('No opaque color ' + selector);
        return [selector, (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)];
      });
    })()`);
    console.log('WORKSPACE_CONTRAST', await run('document.documentElement.dataset.theme'), JSON.stringify(ratios));
    for (const [selector, ratio] of ratios) assert.ok(ratio >= 4.5, selector + ' contrast ' + ratio);
  };

  window.show();
  window.focus();
  contents.focus();
  await wait(`document.querySelector('[data-status="connected"]') && !document.querySelector('.sidebar-toggle')?.disabled`);
  await wait(`document.documentElement.dataset.theme === '${initial ? 'forest' : stage}'`);
  assert.ok(await run("typeof process === 'undefined' && typeof require === 'undefined'"));
  await resize(1180, 820);
  if (initial) {
    await wait("document.querySelector('.first-run-steps') && document.querySelector('.selected-instance .empty-state button')");
    await shot('home');
    assert.equal(await run("getComputedStyle(document.querySelector('.adventure-content h2')).color"), 'rgb(255, 255, 255)');
    await click('.selected-instance .empty-state button');
    await wait("document.querySelector('.settings-storage[open]') && document.activeElement.matches('.settings-storage summary')");
    await page('tasks');
    await click('.task-placeholder button');
    await wait("document.querySelector('.settings-storage[open]')");
    await page('home');
    await click('.account-chooser .text-button');
    await wait("document.activeElement.matches('.account-form input')");
    await edit('.account-form label:first-of-type input', '小桦');
    await edit('.account-form label:nth-of-type(2) input', 'Birch_01');
    await click('.account-form button[type="submit"]');
    await wait("!document.querySelector('.account-form') && document.querySelector('.account-chooser select').value");
  } else {
    await wait("document.querySelector('.launch-controls > .primary:enabled') && document.querySelector('.player-name span')?.textContent === 'Birch_01'");
    if (stage === 'sky' || stage === 'night') {
      await wait("document.querySelector('.launch-instance strong')?.textContent === '山谷生存'");
      await loaderRequested.promise;
      await paint();
      const labels = await run(`['.launch-instance p', '.selected-instance .tag', '.instance-item[aria-pressed=true] small']
        .map(selector => document.querySelector(selector)?.textContent)`);
      console.log('WORKSPACE_LOADER_UNCONFIRMED', stage, JSON.stringify(labels));
      assert.ok(labels.every(label => label?.includes('加载器待确认') && !label.includes('原版')), 'No default loader before confirmation');
      if (stage === 'sky') loaderGate.resolve();
      else {
        assert.equal(loaderReads, 1);
        await page('tasks');
        await click('[data-task-center] .section-heading button');
        await page('home');
      }
    }
    await wait("document.querySelector('.instance-item[aria-pressed=true] strong').textContent === '山谷生存' && document.querySelector('.launch-instance p')?.textContent.includes('Fabric')");
    await wait("document.querySelector('.instance-item:nth-child(2) small')?.textContent.includes('原版')");
    await wait("!document.querySelector('.task-pill')?.textContent.includes('正在读取')");
    // The minimal edition omits the per-instance mod task provider.
    const minimal = process.env.KNIT_WORKSPACE_EDITION === 'minimal';
    await wait(`document.querySelector('[data-overview-connection=${minimal ? 'unavailable' : 'confirmed'}]')`);
    if (minimal) assert.equal(await run("document.querySelector('.instance-task-details button') === null"), true);
    await shot('home');
    await textContrast(['.top-nav [aria-current]', '.instance-item[aria-pressed=true] small', '.page-title h1',
      '.launch-controls > .primary', '.player-name h2', '.player-name span', '.version-settings-toggle']);
  }
  await overflow('home');

  if (stage === 'sky' || stage === 'forest') {
    for (const [width, height] of [[1180, 820], [720, 520]]) {
      await resize(width, height);
      await page('home');
      await overflow('launch at ' + width);
      await shot('launch-' + width);
      const firstScreen = await run(`['.launch-instance strong', '.launch-controls > .primary', '.player-name h2'].every(selector => {
        const r = document.querySelector(selector).getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight && r.width > 0 && r.height > 0;
      })`);
      assert.ok(firstScreen, 'Game, account and play visible at ' + width);
      await run(`document.querySelector('[data-page="home"]').focus()`);
      const visited = [];
      const controls = ['.launch-controls > .primary', '.account-chooser select', '.version-settings-toggle'];
      for (let i = 0; i < 30 && visited.length < controls.length; i++) {
        await press('Tab');
        const current = await run(`${JSON.stringify(controls)}.find(selector => document.activeElement.matches(selector))`);
        if (current) visited.push(current);
      }
      assert.deepEqual(visited, controls);
      await press('Enter');
      await wait("document.querySelector('.version-settings-toggle[aria-expanded=true]')");
      await press('Enter');
      await wait("document.querySelector('.version-settings-toggle[aria-expanded=false]')");
    }
    await resize(1180, 820);
    await page('home');
    await run("document.querySelector('.instance-item').focus()");
    await run("document.addEventListener('keydown', e => { document.body.dataset.observedKey = e.key; }, { once: true })");
    await press('Down');
    assert.equal(await run('document.body.dataset.observedKey'), 'ArrowDown');
    assert.equal(await run("document.activeElement.matches('.instance-item:nth-child(2)') && document.querySelector('.instance-item').getAttribute('aria-pressed') === 'true'"), true);
    await press('End');
    assert.equal(await run("document.activeElement.matches('.instance-item:nth-child(3)')"), true);
    await press('Home');
    await run("document.querySelector('.quick-find').focus()");
    await press('K', ['control']);
    await wait("document.activeElement.matches('.find-dialog input')");
    await edit('.find-dialog input', '不存在的页面');
    await wait("document.querySelector('.find-dialog [role=status]')");
    await press('Escape');
    await wait("document.activeElement.matches('.quick-find') && !document.querySelector('dialog[open]')");
    await click('.quick-find');
    await edit('.find-dialog input', '工坊');
    await wait("document.querySelectorAll('.find-dialog [role=option]').length === 1");
    await press('Enter');
    await wait("document.querySelector('.launch-instance strong').textContent === '红石工坊'");
    assert.equal(launches, 0);
    await click('.instance-item');
    await run("document.querySelector('.launch-controls > .primary').focus()");
    await press('Enter');
    await wait("document.querySelector('.launch-controls [role=alert]') && document.querySelector('.launch-controls > .primary:enabled')");
    assert.equal(launches, 1);
    await shot('launch-error');
    await click('.instance-item:nth-child(2)');
    await click('.instance-item');
    await click('.sidebar-toggle');
    await wait("document.querySelector('.sidebar-collapsed') && !document.querySelector('.sidebar-toggle').disabled");
    await overflow('collapsed');
    await click('.sidebar-toggle');
    await wait("!document.querySelector('.sidebar-collapsed') && !document.querySelector('.sidebar-toggle').disabled");
  }

  if (stage === 'forest') {
    await require('./smoke-task-center.cjs')(window, games[0].instanceId, (_window, expression) => wait(expression));
    await page('tasks');
    await wait("document.querySelectorAll('.task-record:not([hidden])').length === 2");
    await click('.task-filters button:nth-child(2)');
    await wait("document.querySelector('.task-zero') && !document.querySelector('.task-record:not([hidden])')");
    await click('.task-filters button:nth-child(4)');
    await wait("document.querySelectorAll('.task-record:not([hidden])').length === 2");
    await page('downloads');
    if (process.env.KNIT_WORKSPACE_EDITION === 'standard') {
      await click('.web-import');
      await wait("document.querySelector('.web-extensions .web-address') && document.querySelector('.quick-find').getClientRects().length === 0");
    }
    await page('settings');
    await click('.plugin-settings summary');
    if (process.env.KNIT_WORKSPACE_EDITION === 'standard') {
      await wait("document.querySelector('.plugin-settings summary').textContent.includes('标准版')");
    }
    await edit('.plugin-search input', 'oucl.workbench');
    await wait("document.querySelectorAll('.plugin-list li').length === 1");
    await edit('.plugin-search input', '');
    await click('.plugin-settings summary');
    if (process.env.KNIT_WORKSPACE_EDITION === 'standard') {
      await page('tools');
      await click('.feature-center-tabs button:first-child');
    }
  }
  if (stage === 'sand') {
    await page('tasks');
    await click('.task-filters button:nth-child(3)');
    await wait("document.querySelectorAll('.task-record:not([hidden])').length === 1 && document.querySelector('.task-record:not([hidden]) [data-task-state=needsRecovery]')");
    await shot('recover');
  }
  const routes = await run("[...document.querySelectorAll('.top-nav [data-page], .task-link')].map(e => e.dataset.page)");
  for (const [width, height] of [[720, 520], [920, 640], [1180, 820]]) {
    await resize(width, height);
    for (const route of routes) {
      console.log('WORKSPACE_VIEW', stage, width, route);
      await page(route);
      await overflow(route + ' at ' + width);
      if (route === 'settings') {
        await click('.settings-appearance summary');
        await overflow('theme editor at ' + width);
        if (stage === 'night' && width === 720) await shot('editor-small');
        if (width === 920) await shot('editor-920');
        await click('.settings-appearance summary');
      }
      if (stage === 'forest' || initial && width === 720) await shot(route + '-' + width);
    }
  }
  await click('.theme-shortcut');
  await wait("document.querySelector('.settings-appearance[open]') && document.activeElement.matches('.settings-appearance summary')");
  await shot('preferences');
  const previous = initial ? 'forest' : stage;
  const next = themes[(themes.indexOf(previous) + 1) % themes.length];
  const pick = async theme => {
    await click(`.palette-button:nth-child(${themes.indexOf(theme) + 1})`);
    await wait(`document.documentElement.dataset.theme === '${theme}'`);
  };
  await pick(next);
  await textContrast(['.theme-actions button:first-child', '.theme-actions .text-button', '.palette-button[aria-pressed=true]']);
  await click('.theme-actions .text-button');
  await wait(`document.documentElement.dataset.theme === '${previous}'`);
  if (stage !== 'forest') {
    await pick(next);
    await click('.theme-actions button:first-child');
    await wait("document.querySelector('.appearance-settings [role=status]')?.textContent.includes('已保存')");
    assert.equal((await run('window.oucl.getDesktop()')).data.appearance.accent,
      ['#50765a', '#407da0', '#b3a0df', '#a47543'][themes.indexOf(next)]);
  }
  console.log('WORKSPACE_STAGE_PASS', JSON.stringify({ stage, edition: process.env.KNIT_WORKSPACE_EDITION, platform: process.platform,
    electron: process.versions.electron, routes, launches, isolated: true, inventoryFixture: !initial }));
}

const timeout = setTimeout(() => { console.error('WORKSPACE_TIMEOUT'); app.exit(1); }, 72000);
app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', () => {
    void audit(window).then(() => { clearTimeout(timeout); window.destroy(); app.quit(); }).catch(async error => {
      console.error(error);
      if (output && !window.isDestroyed()) await writeFile(path.join(output, stage + '-failure.png'), (await window.webContents.capturePage()).toPNG());
      app.exit(1);
    });
  });
});
require(path.join(process.env.OUCL_SMOKE_BUILD_ROOT, 'main/index.cjs'));
