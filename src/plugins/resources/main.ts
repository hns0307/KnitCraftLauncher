import { shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { RESOURCE_LIBRARY_CHANNELS, ResourceContractError, isResourcePayload } from '../../shared/contracts/resources.js';
import type { ResourceChannel, ResourceData, ResourceDispatcher, ResourcePayloads } from '../../shared/contracts/resources.js';
import { handleResources } from '../../ipc/resources.js';
import { ResourceService } from '../../services/resources/service.js';
import { ModrinthClient } from '../../services/resources/modrinth.js';
import { addLibraryAddon } from '../../services/resources/instance-addon.js';
import { ensureChildDirectory } from '../../services/install/instance-files.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const installer = context.require('installer');
  const resources = new ResourceService(storage, installer, new ModrinthClient(context.environment.transport));
  context.onDispose(() => resources.close());
  await resources.initialize();
  context.provide('resources', resources);
  context.whileBusy(() => resources.hasLiveTasks());
  context.registerTasks(['download'], resources);
  for (const channel of RESOURCE_LIBRARY_CHANNELS) context.handle(channel, (_event, input, trusted) =>
    handleResources(channel, input, trusted(), randomUUID(), (async (selected: ResourceChannel, payload: ResourcePayloads[ResourceChannel], requestId: string) => {
      let data: ResourceData[typeof selected];
      if (selected === 'resources:download' && isResourcePayload(payload, 'resources:download')) data = await resources.download(requestId, payload);
      else if (selected === 'resources:addToInstance' && isResourcePayload(payload, 'resources:addToInstance')) data = await addLibraryAddon(storage, installer, payload, trusted);
      else if (selected === 'resources:library') data = await resources.library();
      else if (selected === 'resources:open') {
        const registration = await storage.readInstallation();
        if (!registration) throw new ResourceContractError('ROOT_UNAVAILABLE');
        const directory = await ensureChildDirectory(registration.data.dataDirectory, 'resource-library');
        if (!trusted()) throw new ResourceContractError('INVALID_SENDER');
        if (await shell.openPath(directory)) throw new ResourceContractError('UNAVAILABLE');
        data = { opened: true };
      } else throw new ResourceContractError('INVALID_ARGUMENT');
      return data;
    }) as ResourceDispatcher), channel === 'resources:download' || channel === 'resources:addToInstance');
}
