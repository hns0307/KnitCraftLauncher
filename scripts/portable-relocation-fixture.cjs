const { dialog, shell } = require('electron');
const { mkdir, readFile, realpath, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const saveData = 'original portable save fixture';
const instanceFolder = ({ rootId, instanceId }) =>
  path.join(process.env.OUCL_SMOKE_GAMES, 'roots', rootId, '.minecraft', 'versions', instanceId);

async function seedSave(instance) {
  const world = path.join(instanceFolder(instance), 'saves', 'SmokeWorld');
  await mkdir(world, { recursive: true });
  await writeFile(path.join(world, 'level.dat'), saveData);
}

async function verifySave(window, instance) {
  const original = shell.openPath;
  let opened;
  shell.openPath = async directory => { opened = directory; return ''; };
  try {
    const result = await window.webContents.executeJavaScript(`window.oucl.openInstanceFolder(${JSON.stringify(instance.instanceId)}, 'saves')`);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(opened, await realpath(path.join(instanceFolder(instance), 'saves')));
    assert.equal(await readFile(path.join(opened, 'SmokeWorld', 'level.dat'), 'utf8'), saveData);
  } finally { shell.openPath = original; }
}

async function verifyGameReadSave(instance) {
  const opened = path.join(instanceFolder(instance), 'smoke-save-opened.dat');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      if (await readFile(opened, 'utf8') === saveData) return;
    } catch (error) {
      // Windows can briefly deny reads while the fixture JVM closes its copy.
      if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error;
    }
    await delay(50);
  }
  assert.fail('The restarted JVM did not read the original save');
}

async function verifyRelocation(window, until) {
  const run = script => window.webContents.executeJavaScript(script);
  const profile = process.env.OUCL_SMOKE_PROFILE;
  const installationFile = path.join(profile, 'metadata', 'installation.json');
  const original = await readFile(installationFile, 'utf8');
  const saved = JSON.parse(original);
  const instance = JSON.parse(await readFile(path.join(profile, 'smoke-game.json'), 'utf8'));
  assert.notEqual(saved.data.dataDirectory, await realpath(process.env.OUCL_SMOKE_GAMES));

  const button = label => `[...document.querySelectorAll('.registered-root button')].find(item => item.textContent === ${JSON.stringify(label)})`;
  const retry = button('重新检测');
  const relocate = button('选择游戏库新位置');
  await run("document.querySelector('.top-nav [data-page=settings]').click()");
  await until(window, `${retry} && ${relocate}`);
  await run(`${retry}.click()`);
  assert.deepEqual((await run('window.oucl.listRoots()')).data.items.map(item => [item.rootId, item.available]), [[instance.rootId, false]]);

  const showOpenDialog = dialog.showOpenDialog;
  let selection, calls = 0;
  dialog.showOpenDialog = async (_window, options) => {
    assert.deepEqual(options.properties, ['openDirectory']);
    calls++;
    return selection ? { canceled: false, filePaths: [selection] } : { canceled: true, filePaths: [] };
  };
  try {
    const choose = () => run('window.oucl.chooseRoot(crypto.randomUUID())');
    assert.equal((await choose()).data.selection, 'cancelled');
    assert.equal(await readFile(installationFile, 'utf8'), original);
    selection = path.join(path.dirname(process.env.OUCL_SMOKE_GAMES), 'unrelated games');
    await mkdir(selection);
    const wrong = await choose();
    assert.equal(wrong.error?.code, 'ROOT_MISMATCH');
    assert.equal(await readFile(installationFile, 'utf8'), original);

    selection = process.env.OUCL_SMOKE_GAMES;
    await until(window, `${relocate} && !${relocate}.disabled`);
    await run(`${relocate}.click()`);
    await until(window, `document.querySelector('.registered-root span')?.textContent === '目录已登记'`);
    assert.equal(calls, 3);
    assert.deepEqual(JSON.parse(await readFile(installationFile, 'utf8')), {
      ...saved, revision: saved.revision + 1, data: { rootId: instance.rootId, dataDirectory: await realpath(selection) },
    });
    await verifySave(window, instance);
    return instance;
  } finally { dialog.showOpenDialog = showOpenDialog; }
}

module.exports = { seedSave, verifyGameReadSave, verifyRelocation, verifySave };
