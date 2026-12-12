const assert = require('node:assert/strict');

/** Check the actual edition, then leave multiplayer off during the offline JVM fixture. */
module.exports = async function verifyMultiplayer(window, edition, channels, toggle, until) {
  const run = script => window.webContents.executeJavaScript(script);
  const bundled = edition.id !== 'minimal';
  const supported = bundled && process.platform === 'win32' && process.arch === 'x64';
  const id = 'oucl.multiplayer';
  const tools = "document.querySelector('.top-nav button[data-page=tools]')";
  const entry = "[...document.querySelectorAll('.feature-center-tabs button')].some(button => button.textContent === '联机中心')";

  async function published(enabled) {
    const handshake = await run('window.oucl.handshake()');
    assert.ok(handshake.ok);
    assert.ok(handshake.data.capabilities.includes('game.v1'));
    assert.equal(handshake.data.capabilities.includes('multiplayer.v1'), enabled);
    assert.equal(channels.has('multiplayer:request'), enabled);
    if (!bundled) {
      assert.equal(await run("typeof window.oucl.multiplayer"), 'undefined');
      assert.equal(await run(`Boolean(${tools})`), false);
      return;
    }
    await run(`window.dispatchEvent(new Event('focus')); ${tools}.click()`);
    await until(window, `document.querySelector('.feature-center-tabs') && ${entry} === ${enabled}`);
    if (enabled) {
      const snapshot = await run("window.oucl.multiplayer({ action: 'snapshot' })");
      assert.ok(snapshot.ok);
      assert.equal(snapshot.data.supported, true);
      assert.equal(snapshot.data.engineInstalled, false);
      assert.equal(snapshot.data.room, null);
    }
  }

  await published(supported);
  if (!supported) {
    console.log('SMOKE_MULTIPLAYER_ABSENT_PASS', edition.id);
    return;
  }
  assert.ok((await toggle(window, id, false)).ok);
  await published(false);
  await until(window, `(await window.oucl.plugins({ kind: 'list' })).data?.plugins.some(item =>
    item.id === 'oucl.multiplayer' && item.state === 'disabled')`);
  console.log('SMOKE_MULTIPLAYER_DISABLED_PASS', edition.id);
  return async () => {
    assert.ok((await toggle(window, id, true)).ok);
    await published(true);
    console.log('SMOKE_MULTIPLAYER_RESTORED_PASS', edition.id);
  };
};
