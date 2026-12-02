import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const java = context.require('java');
  context.whileBusy(() => java.hasAutomaticWork());
}
