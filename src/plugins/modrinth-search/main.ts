import { randomUUID } from 'node:crypto';
import { handleResources } from '../../ipc/resources.js';
import { RESOURCE_SEARCH_CHANNELS, ResourceContractError, isResourcePayload } from '../../shared/contracts/resources.js';
import type { ResourceDispatcher } from '../../shared/contracts/resources.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const { client } = context.require('resources');
  const dispatch = (async (channel, payload) => {
    if (channel === 'resources:search' && isResourcePayload(payload, 'resources:search')) return client.search(payload);
    if (channel === 'resources:versions' && isResourcePayload(payload, 'resources:versions')) return client.versions(payload);
    throw new ResourceContractError('INVALID_ARGUMENT');
  }) as ResourceDispatcher;
  for (const channel of RESOURCE_SEARCH_CHANNELS) context.handle(channel, (_event, input, trusted) =>
    handleResources(channel, input, trusted(), randomUUID(), dispatch));
}
