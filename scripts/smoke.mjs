import { spawn } from 'node:child_process';
import { once } from 'node:events';
import electron from 'electron';
import ts from 'typescript';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { editionCatalog, generatePluginTypes } from './plugin-catalog.mjs';

const profile = await mkdtemp(path.join(tmpdir(), 'oucl-smoke-'));
let games;
async function run(executable, args, env) {
  const child = spawn(executable, args, { stdio: 'inherit', windowsHide: true, env });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw new Error(path.basename(executable) + ' exited with ' + (code ?? signal));
}
try {
  await generatePluginTypes();
  const { edition, records } = await editionCatalog(process.env.OUCL_EDITION ?? 'campus');
  const entries = records.filter(record => record.files.preload)
    .map(record => path.join('src/plugins', record.folder, record.files.preload));
  const program = ts.createProgram(entries, { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext });
  const checker = program.getTypeChecker();
  const methods = ['handshake', 'plugins', ...entries.flatMap(file => {
    const source = program.getSourceFile(file);
    const module = checker.getSymbolAtLocation(source);
    const factory = checker.getExportsOfModule(module).find(symbol => symbol.name === 'default');
    const [signature] = checker.getTypeOfSymbolAtLocation(factory, source).getCallSignatures();
    return checker.getPropertiesOfType(signature.getReturnType()).map(symbol => symbol.name);
  })];
  const environment = {
    ...process.env,
    OUCL_SMOKE_PROFILE: profile,
    OUCL_SMOKE_BRIDGE_KEYS: JSON.stringify(methods),
    OUCL_SMOKE_CATALOG: JSON.stringify({ edition, manifests: records.map(item => item.manifest) }),
    OUCL_SMOKE_BUILD_ROOT: path.resolve(process.env.OUCL_BUILD_ROOT ?? 'dist'),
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
    games = await mkdtemp(path.join(tmpdir(), 'oucl-smoke-games-'));
    Object.assign(environment, { OUCL_SMOKE_GAMES: games, OUCL_SMOKE_JAVA: path.join(javaHome, 'bin/java.exe'), OUCL_SMOKE_JAR: jar });
  }
  for (const mode of ['clean', 'restart']) {
    await run(electron, [...flags, path.resolve('scripts/electron-smoke.cjs')], { ...environment, OUCL_SMOKE_MODE: mode });
  }
} finally {
  if (games) await rm(games, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
