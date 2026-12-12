import { randomUUID } from 'node:crypto';
import { OfficialMetadataReader } from '../../services/catalog/transport.js';
import { InstallMetadataService } from '../../services/catalog/install-metadata.js';
import { InstallerService } from '../../services/install/installer.js';
import { LoaderMetadataClient, isOfficialLoaderMetadataUrl } from '../../services/loaders/metadata.js';
import { LoaderInstallMetadataService } from '../../services/loaders/install-metadata.js';
import { LoaderMavenResolver } from '../../services/loaders/maven.js';
import { InstallerArtifactResolver } from '../../services/loaders/installer-artifact.js';
import { InstallerPreparationService } from '../../services/loaders/installer-preparation.js';
import { checkInstalledVanilla } from '../../services/install/instance-integrity.js';
import { IntegrityAdapter } from '../../ipc/instance-integrity.js';
import { INTEGRITY_CHANNEL } from '../../shared/contracts/instance-integrity.js';
import { InstallerAdapter } from '../../ipc/installer-adapter.js';
import { handleInstances } from '../../ipc/instances.js';
import { handleInstancesV2 } from '../../ipc/instances-v2.js';
import { INSTANCE_CHANNELS, InstanceContractError, TASK_EVENT_CHANNEL } from '../../shared/contracts/instances.js';
import { INSTANCES_V2_LIST_CHANNEL } from '../../shared/contracts/instances-v2.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const java = context.require('java');
  const { tasks, transport, worker } = context.environment;
  const catalog = context.require('catalog');
  const metadata = new InstallMetadataService(catalog, new OfficialMetadataReader(transport));
  // Existing loader instances still require their pinned metadata and launch checks in either edition.
  const loaderCatalog = new LoaderMetadataClient(new OfficialMetadataReader(transport, isOfficialLoaderMetadataUrl));
  const artifacts = context.require('artifacts');
  const installer = new InstallerService(storage, worker('entry.cjs'), metadata,
    new LoaderInstallMetadataService(metadata, loaderCatalog, new LoaderMavenResolver(transport)),
    new InstallerPreparationService(metadata, loaderCatalog, new InstallerArtifactResolver(transport)),
    async (major, id, signal) => (await java.ensure(major, id, signal)).executable,
    context.require('preferences'), transport, artifacts);
  context.onDispose(() => installer.close());
  await installer.initialize();
  const integrity = new IntegrityAdapter((query, signal) =>
    artifacts.withReadOnlyHashes(hashes => checkInstalledVanilla(storage, query, hashes, signal)));
  context.onDispose(() => integrity.close());
  context.onOwnerRevoked(id => integrity.removeSender(id));
  context.handle(INTEGRITY_CHANNEL, (event, input, trusted) => integrity.handle(input, trusted, event.sender.id, randomUUID()));
  const adapter = new InstallerAdapter(installer, storage, tasks);
  context.onDispose(() => adapter.close());
  context.onOwnerRevoked(id => adapter.removeSender(id));
  context.provide('installer', installer);
  context.provide('installerAdapter', adapter);
  context.provide('loaderCatalog', loaderCatalog);
  for (const channel of INSTANCE_CHANNELS) context.handle(channel, (event, input, trusted) =>
    handleInstances(channel, input, trusted(), randomUUID(), adapter.dispatcher(event.sender.id, message => {
      if (!trusted()) throw new InstanceContractError('INVALID_SENDER');
      event.sender.send(TASK_EVENT_CHANNEL, message);
    })));
  context.handle(INSTANCES_V2_LIST_CHANNEL, (_event, input, trusted) => handleInstancesV2(input, trusted(), randomUUID(), async rootId => {
    const registered = await storage.readInstallation();
    if (registered?.data.rootId !== rootId) throw new Error('UNAVAILABLE');
    return installer.listV2(rootId);
  }));
}
