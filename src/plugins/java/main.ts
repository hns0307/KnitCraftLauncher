import { JavaRuntimeService, isJavaMetadataUrl } from '../../services/java/runtime.js';
import { OfficialMetadataReader } from '../../services/catalog/transport.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const java = new JavaRuntimeService(context.require('profiles'), context.require('artifacts'),
    new OfficialMetadataReader(context.environment.transport, isJavaMetadataUrl), undefined, undefined,
    () => context.isEnabled('oucl.java-download'));
  context.provide('java', java);
}
