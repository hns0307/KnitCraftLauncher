import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { builtProduct } from './edition.mjs';

// A single disposable profile survives five real Electron processes. Never use
// the application profile, existing game folders, external downloads or logins.
const build = path.resolve(process.env.OUCL_BUILD_ROOT ?? 'dist');
const product = await builtProduct(build);
const profile = await mkdtemp(path.join(tmpdir(), 'knit-workspace-'));
try {
  const environment = { ...process.env, OUCL_SMOKE_PROFILE: profile, OUCL_SMOKE_BUILD_ROOT: build };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.OUCL_MICROSOFT_CLIENT_ID;
  delete environment.OUCL_PORTABLE_ROOT;
  if (environment.OUCL_SMOKE_REPORT_DIRECTORY) await mkdir(environment.OUCL_SMOKE_REPORT_DIRECTORY, { recursive: true });
  const flags = process.platform === 'linux' && !environment.DISPLAY && !environment.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
  for (const stage of ['initial', 'sky', 'night', 'sand', 'forest']) {
    const child = spawn(electron, [...flags, path.resolve('scripts/electron-workspace-smoke.cjs')], {
      env: { ...environment, KNIT_WORKSPACE_TEST: stage, KNIT_WORKSPACE_EDITION: product.edition },
      stdio: 'inherit', windowsHide: true, timeout: 80000,
    });
    const [code, signal] = await once(child, 'exit');
    if (code !== 0) throw new Error(`Workspace test ${stage} stopped with ${code ?? signal}`);
  }
  console.log('WORKSPACE_RESTART_PASS', product.edition);
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
