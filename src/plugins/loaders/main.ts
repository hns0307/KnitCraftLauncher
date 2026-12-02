import { randomUUID } from 'node:crypto';
import { LOADER_CHANNELS, LoaderContractError } from '../../shared/contracts/loaders.js';
import { handleLoaders } from '../../ipc/loaders.js';
import { LoaderService } from '../../services/loaders/service.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const service = new LoaderService(context.require('loaderCatalog'), context.require('installer'));
  const dispatch = service.dispatcher();
  for (const channel of LOADER_CHANNELS) context.handle(channel, (_event, input, trusted) =>
    handleLoaders(channel, input, trusted(), randomUUID(), (selected, payload, requestId) => {
      if (!context.isEnabled('oucl.' + payload.loader)) throw new LoaderContractError('UNAVAILABLE');
      return dispatch(selected, payload, requestId);
    }));
}
