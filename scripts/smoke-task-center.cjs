const assert = require('node:assert/strict');

/** Verifies the task center reached from a ready instance at the default and minimum window sizes. */
module.exports = async function verifyTaskCenterNavigation(window, instanceId, until) {
  const contents = window.webContents;
  const run = script => contents.executeJavaScript(script);
  const instance = JSON.stringify(`.instance-item[data-instance-id="${instanceId}"]`);
  const open = `document.querySelector(${JSON.stringify(`[data-instance-overview="${instanceId}"] .section-heading button`)})`;
  const previousSize = window.getSize();
  window.focus();
  contents.focus();
  try {
    for (const [width, height] of [[1180, 820], [720, 520]]) {
      window.setSize(width, height);
      await until(window, `window.outerWidth === ${width} && window.outerHeight === ${height}`);
      for (const input of ['mouse', 'keyboard']) {
        await run(`document.querySelector(${instance}).click()`);
        await until(window, `${open}?.getClientRects().length`);
        if (input === 'mouse') {
          const point = await run(`(() => {
            const button = ${open};
            button.scrollIntoView({ block: 'center' });
            const { x, y, width, height } = button.getBoundingClientRect();
            return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
          })()`);
          contents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
          contents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
        } else {
          await run(`${open}.focus()`);
          contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
          contents.sendInputEvent({ type: 'char', keyCode: 'Enter' });
          contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
        }
        await until(window, `document.activeElement?.matches('[data-task-center] h2')
          && document.activeElement.textContent === document.querySelector('main h1')?.textContent`);
        const visible = await run(`(() => {
          const row = document.querySelector('[data-task-center] .install-task');
          if (!row) return false;
          const { x, y, width } = row.getBoundingClientRect();
          return row.contains(document.elementFromPoint(x + width / 2, y + 2));
        })()`);
        assert.ok(visible, `First task row visible at ${width}x${height} after ${input} navigation`);
      }
    }
  } finally {
    window.setSize(...previousSize);
  }
};
