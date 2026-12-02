const assert = require('node:assert/strict');
const { once } = require('node:events');

// The offline accounts and Chromium profile survive full process exits. Only the game
// inventory and the order/availability of the account list are controlled by this fixture.
module.exports = function launchSelectionFixture(stage, originalGameName) {
  const rootId = '00000000-0000-4000-8000-000000000001';
  const instances = ['A', 'B'].map((displayName, index) => ({
    instanceId: `00000000-0000-4000-8000-00000000000${index + 2}`, displayName, mcVersionId: '1.20.1',
    isolation: 'on', state: displayName === 'B' && stage === 'not-ready' ? 'needsRecovery' : 'ready', revision: 1,
  }));
  const [a, b] = instances.map(item => item.instanceId);
  const launch = Promise.withResolvers();
  function handler(channel, original) {
    const list = items => (_event, request) => ({ contractVersion: 1, requestId: request.requestId, ok: true, data: { items } });
    if (channel === 'roots:list') return list([{ rootId, label: '游戏目录 1', available: true }]);
    if (channel === 'tasks:list') return list([]);
    if (channel === 'instances:list') return list(stage === 'missing-instance' ? [instances[0]] : stage === 'reordered' ? instances.toReversed() : instances);
    if (channel === 'accounts:list') return async (...args) => {
      const reply = await original(...args);
      assert.ok(reply.ok);
      const items = reply.data.items;
      if (stage === 'missing-account') return { ...reply, data: { items: items.filter(item => item.gameName !== 'Selection_B') } };
      return stage === 'reordered' ? { ...reply, data: { items: items.toReversed() } } : reply;
    };
    if (channel === 'game:launch') return (event, request) => {
      launch.resolve(request.payload);
      return original(event, request);
    };
    return original;
  }

  async function verify(window, until) {
    const run = code => window.webContents.executeJavaScript(code);
    const wait = expression => until(window, expression);
    const menu = "document.querySelector('.account-chooser select')";
    const button = "document.querySelector('.character-card button.primary')";
    const selected = "document.querySelector('.instance-item[aria-pressed=true]')?.dataset.instanceId";
    const selectAccount = id => run(`(() => {
      const menu = ${menu}; menu.value = ${JSON.stringify(id)}; menu.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const selectInstance = id => run(`document.querySelector('[data-instance-id="${id}"]').click()`);
    if (stage === 'choose') {
      const created = await run("window.oucl.createOfflineAccount(crypto.randomUUID(), { displayName: '乙', gameName: 'Selection_B' })");
      assert.ok(created.ok);
      const loaded = once(window.webContents, 'did-finish-load');
      window.webContents.reload();
      await loaded;
    }
    const { data: { items } } = await run('window.oucl.listAccounts()');
    const accountA = items.find(item => item.gameName === originalGameName).accountId;
    const accountB = items.find(item => item.gameName === 'Selection_B')?.accountId;
    const hasNotice = (panel, text) => `document.querySelector('${panel}')?.textContent.includes('${text}')`;
    if (stage === 'choose') {
      await wait(`${menu}?.value === '${accountA}' && ${selected} === '${a}'`);
      await selectAccount(accountB);
      await selectInstance(b);
    }
    if (stage === 'missing-account') {
      const notice = hasNotice('.account-chooser', '重新选择账号');
      await wait(`${notice} && ${selected} === '${b}' && ${menu}?.value === '' && ${button}?.disabled`);
      await selectAccount(accountA);
      await wait(`!${button}.disabled`);
      return;
    }
    if (stage === 'missing-instance' || stage === 'not-ready') {
      const notice = hasNotice('.selected-instance', '重新选择实例');
      const accountId = stage === 'not-ready' ? accountB : accountA;
      await wait(`${notice} && ${menu}?.value === '${accountId}'`);
      assert.equal(await run(`${button}.disabled`), true);
      assert.equal(await run(selected), stage === 'not-ready' ? b : undefined);
      if (stage === 'missing-instance') {
        await selectInstance(a);
        await wait(`${selected} === '${a}' && !${button}.disabled`);
      }
      return;
    }
    await wait(`${menu}?.value === '${accountB}' && ${selected} === '${b}' && !${button}.disabled`);
    assert.equal(await run(`${menu}.options[0].value`), stage === 'reordered' ? accountB : accountA);
    assert.equal(await run("document.querySelector('.instance-item').dataset.instanceId"), stage === 'reordered' ? b : a);
    if (stage === 'restore') {
      await run(`${button}.click()`);
      assert.deepEqual(await launch.promise, { accountId: accountB, instanceId: b, expectedRevision: 1 });
    }
  }
  return { handler, verify };
};
