const { app, session } = require('electron');
const { createHash } = require('node:crypto');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

app.disableHardwareAcceleration();
const requests = [];
const directory = process.env.OUCL_VALIDATION_DIR;
let blockedRequests = 0;
let started = false;
let heldRequest;
const targets = [
  { loader: 'fabric', minecraftVersion: '1.20.1', loaderVersion: '0.16.14', javaMajor: 17 },
  { loader: 'quilt', minecraftVersion: '1.20.1', loaderVersion: '0.29.2', javaMajor: 17 },
  { loader: 'forge', minecraftVersion: '1.20.1', loaderVersion: '47.4.28', javaMajor: 17 },
  { loader: 'neoforge', minecraftVersion: '1.21.1', loaderVersion: '21.1.265', javaMajor: 21 },
];
const descriptors = new Map();
const versions = [['1.21.1', 21], ['1.20.1', 17], ['26.1', 25]].map(([id, majorVersion]) => {
  const descriptor = { id, type: 'release', javaVersion: { majorVersion } };
  const sha1 = createHash('sha1').update(JSON.stringify(descriptor)).digest('hex');
  const url = `https://piston-meta.mojang.com/v1/packages/${sha1}/${id}.json`;
  descriptors.set(url, descriptor);
  return { id, type: 'release', url, sha1, releaseTime: '2026-01-01T00:00:00Z' };
});
const timeout = setTimeout(() => { console.error('LOCAL_LOADER_TIMEOUT'); app.exit(1); }, 60000);

// Only the network boundary is replaced. The production manifest and descriptor checks still run.
globalThis.fetch = async input => {
  const url = String(input);
  requests.push(url);
  if (heldRequest?.url === url) {
    heldRequest.started = true;
    await heldRequest.promise;
  }
  let value;
  if (url === 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json') value = { versions };
  else if (descriptors.has(url)) value = descriptors.get(url);
  else if (/^https:\/\/meta\.(fabricmc\.net\/v2|quiltmc\.org\/v3)\/versions\/loader\/1\.(20|21)\.1$/.test(url)) {
    const fabric = url.includes('fabricmc'); const minecraft = url.split('/').at(-1);
    value = (fabric ? ['0.20.1', '0.16.14'] : ['0.29.3', '0.29.2']).map(version => ({
      loader: { version, stable: true, maven: `${fabric ? 'net.fabricmc:fabric-loader' : 'org.quiltmc:quilt-loader'}:${version}` },
      intermediary: { version: minecraft, maven: `net.fabricmc:intermediary:${minecraft}` }
    }));
  } else if (url === 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json') value = { promos: { '1.20.1-recommended': '47.4.28', '1.20.1-latest': '47.4.30' } };
  else if (url === 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge') value = { isSnapshot: false, versions: ['21.1.266', '21.1.265'] };
  else { blockedRequests++; throw new Error('UNEXPECTED_EXTERNAL_REQUEST'); }
  return new globalThis.Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
};

async function until(test, description) {
  const deadline = Date.now() + 10000;
  while (!await test()) {
    if (Date.now() > deadline) throw new Error('LOCAL_LOADER_CONDITION_TIMEOUT ' + description);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

async function run(window) {
  if (started) return;
  started = true;
  const evaluate = code => window.webContents.executeJavaScript(code);
  const wait = expression => until(() => evaluate(`Boolean(${expression})`), expression);
  const picker = `document.querySelector('.install-confirm label select')`;
  const version = `document.querySelectorAll('.install-confirm label select')[1]`;
  const panel = `document.querySelector('.install-confirm')`;
  const page = name => evaluate(`document.querySelector('.top-nav button[data-page="${name}"]').click()`);
  const capabilities = async () => (await evaluate('window.oucl.handshake()')).data.capabilities.sort();
  const snapshot = async () => (await evaluate("window.oucl.plugins({kind:'list'})")).data;
  async function minecraft(value) {
    await evaluate(`[...document.querySelectorAll('.version-list li')].find(row=>row.querySelector('strong').textContent==='${value}').querySelector('button').click()`);
    await wait(`document.querySelector('.selected-version')?.textContent==='${value}'`);
  }
  async function loader(value) {
    await evaluate(`(()=>{const element=${picker};element.value='${value}';element.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(`${picker}?.value==='${value}'`);
  }
  async function checkSelection(target) {
    await wait(`${version}?.value==='${target.loaderVersion}'`);
    assert.ok(await evaluate(`${panel}.textContent.includes('官方元数据要求 Java ${target.javaMajor}。')`));
    assert.ok(await evaluate(`${panel}.textContent.includes('尚未完成游戏运行验证')`));
  }
  async function captureForm(filename) {
    await evaluate(`${panel}.scrollIntoView({behavior:'instant',block:'start'})`);
    await wait(`${picker}.getBoundingClientRect().top > 0 && ${picker}.getBoundingClientRect().bottom < innerHeight`);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await writeFile(path.join(directory, filename), (await window.webContents.capturePage()).toPNG());
  }
  async function toggle(kind, enabled, baseline) {
    await page('settings');
    const button = `document.querySelector('.plugin-settings [data-plugin-id="oucl.${kind}"] button')`;
    await wait(`${button} && !${button}.disabled`);
    await evaluate(`document.querySelector('.plugin-settings').open=true; ${button}.click()`);
    await wait(`${button}?.textContent==='${enabled ? '停用' : '启用'}' && !${button}.disabled`);
    assert.equal((await snapshot()).plugins.find(item => item.id === 'oucl.' + kind).state, enabled ? 'enabled' : 'disabled');
    assert.deepEqual(await capabilities(), baseline.filter(item => enabled || item !== `loaders.${kind}.v1`));
    await page('downloads');
    const choices = await evaluate(`[...${picker}.options].filter(option=>!option.disabled).map(option=>option.value)`);
    assert.deepEqual(choices, ['vanilla', ...targets.map(item => item.loader).filter(item => enabled || item !== kind)]);
  }
  async function checkRejection({ loader, loaderVersion, minecraftVersion }, code) {
    const input = JSON.stringify({ loader, minecraftVersion });
    const before = requests.length;
    const catalog = await evaluate(`window.oucl.loaderVersions(${input})`);
    const create = await evaluate(`window.oucl.createLoaderInstance(crypto.randomUUID(), {
      ...${input}, loaderVersion:'${loaderVersion}', rootId:crypto.randomUUID(), displayName:'Fixture', isolation:'on'
    })`);
    assert.equal(catalog.error?.code, code);
    assert.equal(create.error?.code, code);
    assert.equal(requests.length, before);
    assert.ok(await evaluate(`${panel}.querySelector('.primary').disabled`));
  }
  try {
    await wait(`document.querySelector('[data-status="connected"]')`);
    assert.equal((await snapshot()).edition, 'standard');
    const baseline = await capabilities();
    for (const capability of ['instances.v1', 'catalog.v1', 'loaders.v1', ...targets.map(item => `loaders.${item.loader}.v1`)]) {
      assert.ok(baseline.includes(capability), capability);
    }
    await mkdir(directory, { recursive: true });
    await page('downloads');
    await wait(`document.querySelectorAll('.version-list li').length===3`);
    for (const target of targets) {
      await minecraft(target.minecraftVersion);
      await loader(target.loader);
      await checkSelection(target);
      await toggle(target.loader, false, baseline);
      await wait(`${panel}.textContent.includes('当前发行版尚未启用所选加载器。')`);
      assert.ok(await evaluate(`${picker}.selectedOptions[0].disabled && ${version}.disabled && ${version}.value===''`));
      await checkRejection(target, 'UNAVAILABLE');
      await captureForm(`disabled-${target.loader}.png`);
      await loader('vanilla');
      await wait(`${panel}.textContent.includes('此 Minecraft 版本可安装原版。')`);
      for (const { loader: kind, minecraftVersion, loaderVersion } of targets) {
        if (kind === target.loader) continue;
        const result = await evaluate(`window.oucl.loaderVersions(${JSON.stringify({ loader: kind, minecraftVersion })})`);
        assert.ok(result.data.items.some(item => item.loaderVersion === loaderVersion && item.stable && item.support === 'unverified'));
      }
      await toggle(target.loader, true, baseline);
      await loader(target.loader);
      await checkSelection(target);
      console.log('LOCAL_LOADER_RESTORED', target.loader);
    }
    for (const target of targets.filter(item => item.loader === 'forge' || item.loader === 'neoforge')) {
      await loader('vanilla');
      const minecraftVersion = target.loader === 'forge' ? '1.21.1' : '1.20.1';
      await minecraft(minecraftVersion);
      await wait(`${panel}.textContent.includes('此 Minecraft 版本可安装原版。')`);
      await loader(target.loader);
      await wait(`${panel}.textContent.includes('当前 Minecraft 与加载器组合尚未接入。')`);
      await checkRejection({ ...target, minecraftVersion }, 'VERSION_UNSUPPORTED');
    }
    await loader('vanilla');
    await minecraft('26.1');
    await wait(`${panel}.querySelector('.form-error')?.textContent.includes('无法安装此版本。')`);
    assert.ok(await evaluate(`${panel}.querySelector('.form-error').textContent.includes('Java 25') && ${panel}.querySelector('.primary').disabled`));
    assert.deepEqual((await evaluate('window.oucl.listRoots()')).data.items, []);

    // Deliver the older Fabric response after switching to Quilt, without relying on network timing.
    await minecraft('1.20.1');
    await wait(`${panel}.textContent.includes('此 Minecraft 版本可安装原版。')`);
    heldRequest = { url: 'https://meta.fabricmc.net/v2/versions/loader/1.20.1', ...Promise.withResolvers() };
    await loader('fabric');
    await until(() => heldRequest.started, 'Fabric request');
    await loader('quilt');
    await wait(`${version}?.value==='0.29.2'`);
    heldRequest.resolve();
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await evaluate(`${version}.value`), '0.29.2');
    heldRequest = { url: 'https://meta.quiltmc.org/v3/versions/loader/1.21.1', ...Promise.withResolvers() };
    await minecraft('1.21.1');
    await until(() => heldRequest.started, 'Quilt request');
    assert.ok(await evaluate(`${version}.disabled && ${version}.value===''`));
    heldRequest.resolve();
    await wait(`${version}?.value==='0.29.3'`);
    await minecraft('1.20.1');
    await wait(`${version}?.value==='0.29.2'`);
    await captureForm('loader-selection.png');
    window.setSize(720, 560);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false);
    assert.equal(blockedRequests, 0);
    const report = { timestamp: new Date().toISOString(), status: 'PASS', edition: 'standard', platform: process.platform,
      electron: process.versions.electron, productionMainAndPreload: true, fixtureMetadata: true, externalNetworkRequests: 0,
      installationAdmitted: false, selections: targets.map(({ loader, minecraftVersion, javaMajor, loaderVersion }) => ({
        loader, minecraftVersion, javaMajor, selectedVersion: loaderVersion, unverified: true,
      })), disabledAndRestored: targets.map(item => item.loader),
      unrelatedCatalogsAvailable: true, vanillaCompatible: true, unsupportedMatrixBlocked: true, unsupportedJavaBlocked: true,
      staleCatalogResponseIgnored: true, oldMinecraftOptionsCleared: true, smallWindowNoOverflow: true, metadataRequests: requests.length };
    await writeFile(path.join(directory, 'smoke.json'), JSON.stringify(report, null, 2));
    clearTimeout(timeout);
    app.quit();
  } catch (error) { clearTimeout(timeout); console.error(error); app.exit(1); }
}

(async () => {
  const profile = process.env.OUCL_LOCAL_LOADER_PROFILE; assert.ok(profile && path.basename(profile).startsWith('loader-local-'));
  app.setPath('userData', profile);
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { blockedRequests++; callback({ cancel: true }); });
  });
  app.on('browser-window-created', (_event, window) => { window.webContents.setBackgroundThrottling(false); window.webContents.once('did-finish-load', () => { void run(window); }); });
  require('./electron-network-fixture.cjs')(globalThis.fetch);
  require(path.join(process.env.OUCL_SMOKE_BUILD_ROOT, 'main/index.cjs'));
})().catch(error => { clearTimeout(timeout); console.error(error); app.exit(1); });
