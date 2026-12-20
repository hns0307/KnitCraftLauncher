import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import electron from 'electron';
import { esbuildPluginCatalog, generatePluginTypes } from './plugin-catalog.mjs';

await generatePluginTypes();

const fixtures = {
  'web-pack-retry': ['web-pack-retry-ui', 'verifyWebPackRetry'],
  maintenance: ['maintenance-ui', 'verifyMaintenance'],
  plugins: ['plugin-fallback-ui', 'verifyPluginFallback'],
  'first-run': ['first-run-ui', 'verifyFirstRun'],
  'session-renders': ['session-renders-ui', 'verifySessionRenders'],
};
const fixture = fixtures[process.argv[2]] ?? ['install-retry-ui', 'verifyInstallRetry'];
const directory = await mkdtemp(path.join(tmpdir(), 'oucl-renderer-fixture-'));
try {
  await build({ entryPoints: [`tests/runtime/${fixture[0]}.tsx`], bundle: true, platform: 'browser', format: 'iife', globalName: 'rendererFixture', target: 'es2023',
    outfile: path.join(directory, 'renderer.js'), jsx: 'automatic', plugins: [esbuildPluginCatalog()], define: { 'process.env.NODE_ENV': '"production"' } });
  await writeFile(path.join(directory, 'index.html'), `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'">
    <div id="root"></div><script src="renderer.js" defer></script>`);
  await writeFile(path.join(directory, 'main.cjs'), `
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.setPath('userData', __dirname);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  await window.loadFile(path.join(__dirname, 'index.html'));
  await window.webContents.executeJavaScript('rendererFixture.${fixture[1]}()');
  console.log('${fixture[0]} passed in Electron', process.versions.electron);
  window.destroy();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const flags = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
  const child = spawn(electron, [...flags, path.join(directory, 'main.cjs')], { env, stdio: 'inherit', timeout: 65000, windowsHide: true });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw new Error(`${fixture[0]} exited with ${code ?? signal}`);
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
