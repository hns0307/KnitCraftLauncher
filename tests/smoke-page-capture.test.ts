import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

function frame(page: string, tab: string) {
  return {
    isEmpty: () => page.length === 0,
    toPNG: () => Buffer.from(page),
    crop: () => ({ toPNG: () => Buffer.from(tab) }),
  };
}

function renderer(capture: () => ReturnType<typeof frame>) {
  return {
    executeJavaScript: async () => ({ x: 0, y: 0, width: 200, height: 40 }),
    capturePage: async () => capture(),
  };
}

interface Evidence { png: Buffer; sha256: string; navigationSha256: string; attempts: number }
const source = path.resolve(process.env.OUCL_SOURCE_ROOT ?? process.cwd());
const { capturePageEvidence } = createRequire(import.meta.url)(path.join(source, 'scripts/smoke-page-capture.cjs')) as {
  capturePageEvidence(contents: ReturnType<typeof renderer>, name: string, selector: string, previous: Record<string, Evidence>): Promise<Evidence>;
};

test('page evidence retries empty, repeated and stale navigation frames', async () => {
  const home = await capturePageEvidence(renderer(() => frame('home', 'home')), 'home', '.character-card', {});
  const frames = [frame('', ''), frame('home', 'home'), frame('home updated', 'home'), frame('catalog', 'downloads')];
  const downloads = await capturePageEvidence(renderer(() => frames.shift()!), 'downloads', '.download-tabs', { home });
  assert.equal(downloads.png.toString(), 'catalog');
  assert.equal(downloads.attempts, 4);
  assert.notEqual(downloads.sha256, home.sha256);
  assert.notEqual(downloads.navigationSha256, home.navigationSha256);
});

test('page evidence fails with both page names when the compositor never advances', async () => {
  let captures = 0;
  const stuck = renderer(() => frame(`tools ${captures++}`, 'tools'));
  const tools = await capturePageEvidence(stuck, 'tools', '.feature-center-tabs', {});
  await assert.rejects(capturePageEvidence(stuck, 'settings', '.settings-grid', { tools }),
    /SMOKE_PAGE_CAPTURE_FAILED settings after 5 attempts: .*tools/);
  assert.equal(captures, 6);
});
