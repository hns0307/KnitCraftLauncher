import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const installer = context.require('installer');
  context.whileBusy(() => installer.hasLiveInstalls());
}
