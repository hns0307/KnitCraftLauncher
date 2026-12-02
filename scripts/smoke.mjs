import { spawn } from 'node:child_process';
import { once } from 'node:events';
import electron from 'electron';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { editionCatalog, generatePluginTypes } from './plugin-catalog.mjs';
import { builtProduct } from './edition.mjs';
import { bridgeMethods } from './smoke-bridge.mjs';

const profile = await mkdtemp(path.join(tmpdir(), 'oucl-smoke-'));
let games;
async function run(executable, args, env) {
  const child = spawn(executable, args, { stdio: 'inherit', windowsHide: true, env });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw new Error(path.basename(executable) + ' exited with ' + (code ?? signal));
}
try {
  await generatePluginTypes();
  const buildRoot = path.resolve(process.env.OUCL_BUILD_ROOT ?? 'dist');
  const product = await builtProduct(buildRoot);
  const { edition, records } = await editionCatalog(product.edition);
  const methods = bridgeMethods(records);
  const environment = {
    ...process.env,
    OUCL_SMOKE_PROFILE: profile,
    OUCL_SMOKE_BRIDGE_KEYS: JSON.stringify(methods),
    OUCL_SMOKE_CATALOG: JSON.stringify({ edition, manifests: records.map(item => item.manifest) }),
    OUCL_SMOKE_BUILD_ROOT: buildRoot,
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.OUCL_MICROSOFT_CLIENT_ID;
  const flags = process.platform === 'linux' && !environment.DISPLAY && !environment.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
  const javaHome = process.platform === 'win32' && process.env.OUCL_SMOKE_OFFLINE === '1'
    ? process.env.OUCL_SMOKE_JAVA_HOME : undefined;
  if (javaHome) {
    const source = path.join(profile, 'Main.java');
    const classes = path.join(profile, 'smoke-classes');
    const jar = path.join(profile, 'smoke-client.jar');
    await mkdir(classes);
    await writeFile(source, [
      'package net.minecraft.client.main;',
      'public final class Main {',
      '  public static void main(String[] args) throws InterruptedException {',
      '    System.out.println("OUCL_LOCAL_JVM_FIXTURE");',
      '    Thread.sleep(60000);',
      '  }',
      '}',
    ].join('\n'));
    await run(path.join(javaHome, 'bin/javac.exe'), ['--release', '17', '-d', classes, source], environment);
    await run(path.join(javaHome, 'bin/jar.exe'), ['--create', '--file', jar, '-C', classes, '.'], environment);
    Object.assign(environment, { OUCL_SMOKE_JAVA: path.join(javaHome, 'bin/java.exe'), OUCL_SMOKE_JAR: jar });
  }
  const smoke = mode => run(electron, [...flags, path.resolve('scripts/electron-smoke.cjs')], { ...environment, OUCL_SMOKE_MODE: mode });
  if (javaHome && product.edition === 'standard') {
    const portable = path.join(profile, 'portable');
    const moved = path.join(profile, 'portable moved');
    const profilePath = path.join(product.runtimeDirectory, 'oucl-smoke-profile');
    environment.OUCL_SMOKE_PORTABLE = '1';
    environment.OUCL_SMOKE_PROFILE = path.join(portable, profilePath);
    environment.OUCL_SMOKE_GAMES = path.join(portable, product.gameDirectory);
    await mkdir(environment.OUCL_SMOKE_PROFILE, { recursive: true });
    await mkdir(environment.OUCL_SMOKE_GAMES, { recursive: true });
    await smoke('clean');
    await rename(portable, moved);
    environment.OUCL_PORTABLE_ROOT = moved;
    environment.OUCL_SMOKE_PROFILE = path.join(moved, profilePath);
    environment.OUCL_SMOKE_GAMES = path.join(moved, product.gameDirectory);
    await smoke('relocate');
  } else {
    if (javaHome) {
      games = await mkdtemp(path.join(tmpdir(), 'oucl-smoke-games-'));
      environment.OUCL_SMOKE_GAMES = games;
    }
    await smoke('clean');
  }
  await smoke('restart');
} finally {
  if (games) await rm(games, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
