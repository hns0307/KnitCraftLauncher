import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { builtProduct } from './edition.mjs';

const buildRoot = path.resolve(process.env.OUCL_SMOKE_BUILD_ROOT ?? process.env.OUCL_BUILD_ROOT ?? 'dist');
assert.equal((await builtProduct(buildRoot)).edition, 'standard');
const profile = await mkdtemp(path.join(tmpdir(), 'loader-local-'));
try {
  const directory = path.join(profile, 'loaders');
  const destination = process.env.OUCL_SMOKE_REPORT_DIRECTORY
    ? path.resolve(process.env.OUCL_SMOKE_REPORT_DIRECTORY, 'loaders')
    : path.resolve(process.env.OUCL_VALIDATION_DIR ?? 'release/smoke/standard/loaders');
  const environment = { ...process.env, OUCL_LOCAL_LOADER_PROFILE: profile, OUCL_VALIDATION_DIR: directory, OUCL_SMOKE_BUILD_ROOT: buildRoot };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.OUCL_MICROSOFT_CLIENT_ID;
  delete environment.OUCL_PORTABLE_ROOT;
  const flags = process.platform === 'linux' && !environment.DISPLAY && !environment.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
  const child = spawn(electron, [...flags, path.resolve('scripts/electron-loader-local-smoke.cjs')], {
    env: environment, windowsHide: true, stdio: 'inherit',
  });
  const [code, signal] = await once(child, 'exit');
  assert.equal(code, 0, 'Standard loader smoke exited with ' + (code ?? signal));
  await access(path.join(profile, 'metadata/tasks.sqlite'));
  await assert.rejects(access(path.join(profile, 'metadata/owner.lock')), { code: 'ENOENT' });
  const target = path.join(directory, 'smoke.json');
  const report = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(report.status, 'PASS');
  report.ownerReleased = true;
  await writeFile(target, JSON.stringify(report, null, 2) + '\n');
  await cp(directory, destination, { recursive: true });
  console.log('SMOKE_STANDARD_LOADERS_PASS', JSON.stringify(report));
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
