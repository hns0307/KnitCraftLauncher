import { registerElectronWebExtensions } from '../../main/web-extensions.js';
import { webPackImports } from '../../services/web/pack-imports.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const installer = context.require('installer');
  const { metadata, worker, transport, registerDialogGuard } = context.environment;
  const web = await registerElectronWebExtensions({
    metadataDirectory: metadata, archiveWorker: worker('web-archive.cjs'), register: context.handle,
    storage, transport, resourceProvider: () => context.get('resources'),
    ...webPackImports(storage, installer, transport, id => context.isEnabled(id)),
  });
  context.onDispose(() => web.close());
  context.onOwnerRevoked(id => { void web.closeOwner(id).catch(() => {}); });
  context.onWindowHidden(id => web.hideOwner(id));
  context.onDispose(registerDialogGuard(id => web.hideOwner(id)));
}
