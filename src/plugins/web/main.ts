import { randomUUID } from 'node:crypto';
import { registerElectronWebExtensions } from '../../main/web-extensions.js';
import { prepareMrpackImport } from '../../services/packs/mrpack-import.js';
import { WebError } from '../../services/web/errors.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const installer = context.require('installer');
  const { metadata, worker, transport, registerDialogGuard } = context.environment;
  const web = await registerElectronWebExtensions({
    metadataDirectory: metadata, archiveWorker: worker('web-archive.cjs'), register: context.handle,
    storage, transport, resourceProvider: () => context.get('resources'),
    canImportPack: () => context.isEnabled('oucl.pack-import'),
    installPack: async (source, displayName, authorize) => {
      const destination = await storage.readInstallation();
      if (!destination) throw new WebError('INSTANCE_CHANGED');
      const permitted = () => authorize() && context.isEnabled('oucl.pack-import');
      if (!permitted()) throw new WebError('INVALID_SENDER');
      const pack = await prepareMrpackImport(source, {
        dataDirectory: destination.data.dataDirectory, transferResource: installer.transferResource.bind(installer), transport,
      });
      const current = await storage.readInstallation();
      if (!current || current.revision !== destination.revision || current.data.rootId !== destination.data.rootId) throw new WebError('INSTANCE_CHANGED');
      if (!permitted()) throw new WebError('INVALID_SENDER');
      if (pack.loader && !context.isEnabled('oucl.' + pack.loader.kind)) throw new WebError('UNSUPPORTED_IMPORT');
      return installer.createFromPack(randomUUID(), {
        rootId: destination.data.rootId, mcVersionId: pack.mcVersionId, displayName, isolation: 'on',
        ...(pack.loader ? { loader: pack.loader } : {}),
      }, pack);
    },
  });
  context.onDispose(() => web.close());
  context.onOwnerRevoked(id => { void web.closeOwner(id).catch(() => {}); });
  context.onWindowHidden(id => web.hideOwner(id));
  context.onDispose(registerDialogGuard(id => web.hideOwner(id)));
}
