import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { installRelativePath } from '../.test-build/src/core/install/assets.js';
import { artifactSpec } from '../.test-build/src/services/install/metadata-object.js';
import { JavaProbe } from '../.test-build/src/services/java/probe.js';
import { InstallerProcessorExecutor } from '../.test-build/src/services/loaders/processor-executor.js';
import { publishProcessorOutputs, verifyProcessorOutputs } from '../.test-build/src/services/loaders/processor-outputs.js';
import { clientMappingsSpec } from '../.test-build/src/services/loaders/processor-workspace.js';
import { guardDirectory } from '../.test-build/src/services/storage/files.js';
import { ProcessorArchiveValidator } from '../.test-build/src/services/workers/archive-validator.js';
import { HashPool } from '../.test-build/src/services/workers/hash-pool.js';
import { verifyLoaderArtifact } from './loader-download.mjs';

// Test-only host probe. The launcher's Windows Java policy and managed runtimes are unchanged.
async function probeJava(executable) {
  if (process.platform === 'win32') return new JavaProbe().probe(executable);
  assert.equal(process.platform, 'linux');
  assert.ok(path.isAbsolute(executable) && path.basename(executable) === 'java');
  await guardDirectory(path.dirname(executable));
  assert.ok((await lstat(executable)).isFile());
  const { stderr } = await promisify(execFile)(executable, ['-XshowSettings:properties', '-version'], {
    env: { LANG: 'C' }, timeout: 8000, maxBuffer: 65536,
  });
  const property = key => {
    const lines = stderr.split('\n').map(line => line.trim()).filter(line => line.startsWith(key + ' = '));
    assert.equal(lines.length, 1);
    return lines[0].slice(key.length + 3);
  };
  assert.equal(property('os.name'), 'Linux');
  assert.ok(['amd64', 'x86_64'].includes(property('os.arch')));
  assert.equal(property('sun.arch.data.model'), '64');
  const version = property('java.version');
  assert.match(version, /^(17|21)(\.\d+){0,3}$/);
  const major = Number(property('java.specification.version'));
  assert.equal(major, Number(version.split('.')[0]));
  return { version, major, architecture: 'x64', os: 'linux' };
}

/** Execute only the validated six-step client recipe in the disposable artifact directory. */
export async function runLoaderProcessors(metadata, libraries, plan, worker) {
  const { workspace } = plan;
  const major = metadata.version.javaMajor;
  const executable = process.env['OUCL_PROCESSOR_JAVA_' + major];
  if (!executable || !path.isAbsolute(executable)) throw new Error('JAVA_PATH_REQUIRED');
  const hash = new HashPool(worker);
  const validator = new ProcessorArchiveValidator(worker);
  const signal = AbortSignal.timeout(15 * 60 * 1000);
  try {
    const client = metadata.plan.views.find(item => item.area === 'version' && item.path === 'client.jar');
    const artifact = metadata.plan.artifacts.find(item => item.artifactId === client.artifactId);
    await mkdir(path.join(workspace, 'minecraft'));
    const input = await verifyLoaderArtifact(artifactSpec(artifact), path.join(workspace, 'minecraft/client.jar'));
    for (const library of libraries) {
      const file = path.join(workspace, 'libraries', installRelativePath(library.path));
      await mkdir(path.dirname(file), { recursive: true });
      await copyFile(library.file, file, constants.COPYFILE_EXCL);
      const checked = await hash.hash(file, { maximumBytes: library.size, signal });
      assert.equal(checked.sha256, library.sha256);
    }
    for (const step of plan.commands) {
      for (const output of step.outputs) await mkdir(path.dirname(output.file), { recursive: true });
    }
    let runtime;
    const exits = [];
    const executor = new InstallerProcessorExecutor({
      hash,
      start(file, args, options) {
        const child = spawn(file, args, options);
        child.once('close', code => exits.push(code));
        return child;
      },
      probe: { probe: async file => { runtime = await probeJava(file); return runtime; } },
      validateArchive: (...args) => validator.validate(...args),
      prepareMojangMappings: command => verifyLoaderArtifact(clientMappingsSpec(metadata), command.outputs[0].file),
    });
    const result = await executor.run(executable, major, plan, signal);
    assert.equal(exits.length, result.filter(step => step.role !== 'download-mojang-mappings').length);
    const steps = result.map(({ role, outputs }) => ({
      role, exitCode: role === 'download-mojang-mappings' ? null : exits.shift(),
      outputs: outputs.map(({ file, ...proof }) => ({
        path: path.relative(path.join(workspace, 'libraries'), file).split(path.sep).join('/'), ...proof,
      })),
    }));
    const published = path.join(workspace, 'published');
    await mkdir(published);
    await publishProcessorOutputs(workspace, published, steps, hash, signal);
    await verifyProcessorOutputs(published, steps, hash, signal);
    return { java: runtime.version, clientSha1: input.sha1, steps, outputsReverified: true };
  } finally { await hash.close(); }
}
