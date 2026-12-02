import { build as bundle } from 'esbuild';
import { build as render } from 'vite';
import path from 'node:path';
import { rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { editionCatalog, esbuildPluginCatalog, generatePluginTypes, vitePluginCatalog } from './plugin-catalog.mjs';
import { selectedEdition as edition } from './edition.mjs';

await generatePluginTypes();
const { edition: profile } = await editionCatalog(edition);
const includes = name => profile.bundled.includes('oucl.' + name);

const output = path.resolve(process.env.OUCL_BUILD_ROOT ?? 'dist');
const define = { __KCL_EDITION__: JSON.stringify(edition) };
await render({ define, plugins: [vitePluginCatalog(edition)], build: { outDir: path.join(output, 'renderer') } });
await bundle({ define, entryPoints: ['src/main/index.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], plugins: [esbuildPluginCatalog(edition)], outfile: path.join(output, 'main/index.cjs'), logLevel: 'info' });
await bundle({ entryPoints: ['src/ipc/preload.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'es2023', external: ['electron'], plugins: [esbuildPluginCatalog(edition)], outfile: path.join(output, 'preload/index.cjs'), logLevel: 'info' });
await bundle({ entryPoints: ['src/services/workers/entry.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node24', outfile: path.join(output, 'workers/entry.cjs'), logLevel: 'info' });
for (const [plugin, source, target] of [
  ['web', 'src/services/web/archive-worker.ts', 'workers/web-archive.cjs'],
  ['multiplayer', 'src/services/multiplayer/archive-worker.ts', 'main/multiplayer-archive.cjs'],
  ['fixed-pack-preview', 'src/services/packs/fixed-worker.ts', 'workers/fixed-pack.cjs'],
]) {
  const outfile = path.join(output, target);
  if (includes(plugin)) await bundle({ entryPoints: [source], bundle: true, platform: 'node', format: 'cjs', target: 'node24', outfile, logLevel: 'info' });
  else await rm(outfile, { force: true });
}
if (process.platform === 'win32' && process.arch === 'x64' && includes('distribution-execution')) {
  const native = spawnSync(process.execPath, ['scripts/build-distribution-files.mjs'], { stdio: 'inherit', windowsHide: true, env: { ...process.env, OUCL_BUILD_ROOT: output } });
  if (native.error || native.status !== 0) throw new Error('DISTRIBUTION_HELPER_BUILD_FAILED');
}
if (!includes('distribution-execution')) for (const file of ['distribution-files.exe', 'distribution-files.json']) {
  await rm(path.join(output, 'native', file), { force: true });
}
if (process.platform === 'win32' && process.arch === 'x64' && includes('multiplayer')) {
  const compiler = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const room = spawnSync(compiler, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', '/utf8output',
    '/out:' + path.join(output, 'main/oucl-room-process.exe'), path.resolve('src/services/multiplayer/RoomProcess.cs')], {
    stdio: 'inherit', windowsHide: true,
  });
  if (room.error || room.status !== 0) throw new Error('MULTIPLAYER_HELPER_BUILD_FAILED');
}
if (!includes('multiplayer')) await rm(path.join(output, 'main/oucl-room-process.exe'), { force: true });
await writeFile(path.join(output, 'edition'), `${edition}\n`);
