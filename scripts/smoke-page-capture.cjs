const { createHash } = require('node:crypto');

const digest = png => createHash('sha256').update(png).digest('hex');
const MAX_ATTEMPTS = 5;

/** Wait for a paint after navigation and reject stale compositor frames before writing evidence. */
async function capturePageEvidence(contents, name, selector, previous) {
  await contents.executeJavaScript('scrollTo(0, 0)');
  let reason;
  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts++) {
    const nav = await contents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const current = document.querySelector('.top-nav button[aria-current="page"]');
      if (current?.dataset.page !== ${JSON.stringify(name)}
        || current.textContent !== document.querySelector('main h1')?.textContent
        || !document.querySelector(${JSON.stringify(selector)})?.getClientRects().length) return null;
      const { x, y, width, height } = current.parentElement.getBoundingClientRect();
      return { x: Math.floor(x), y: Math.floor(y), width: Math.floor(width), height: Math.floor(height) };
    })()`);
    if (!nav) { reason = 'page changed'; continue; }
    const image = await contents.capturePage();
    if (image.isEmpty()) { reason = 'empty frame'; continue; }
    const png = image.toPNG();
    const sha256 = digest(png);
    // Dynamic body content can change even when the highlighted tab is still the previous one.
    const navigationSha256 = digest(image.crop(nav).toPNG());
    const duplicate = Object.entries(previous).find(([, item]) =>
      item.sha256 === sha256 || item.navigationSha256 === navigationSha256);
    if (!duplicate) return { png, sha256, navigationSha256, attempts };
    reason = `duplicate page or navigation from ${duplicate[0]}`;
  }
  throw new Error(`SMOKE_PAGE_CAPTURE_FAILED ${name} after ${MAX_ATTEMPTS} attempts: ${reason}`);
}

module.exports = { capturePageEvidence };
