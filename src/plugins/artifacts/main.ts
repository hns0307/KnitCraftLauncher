import { InstallArtifacts } from '../../services/install/artifacts.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const artifacts = new InstallArtifacts(context.require('storage'), context.environment.worker('entry.cjs'),
    context.require('preferences'), context.environment.transport);
  context.onDispose(() => artifacts.close());
  context.provide('artifacts', artifacts);
}
