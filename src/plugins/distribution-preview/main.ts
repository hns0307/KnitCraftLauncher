import { randomUUID } from 'node:crypto';
import { DISTRIBUTION_CHANNELS, distributionFailure } from '../../shared/contracts/distribution-preview.js';
import { createDistributionPreviewAdapter } from '../../main/distribution-preview.js';
import type { DistributionPreviewAdapter } from '../../ipc/distribution-preview.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const storage = context.require('storage');
  const history = context.require('distributionHistory');
  const adapters = new Map<number, DistributionPreviewAdapter>();
  const remove = (id: number): void => { adapters.get(id)?.dispose(); adapters.delete(id); };
  context.onOwnerRevoked(remove);
  context.onWindowHidden(remove);
  context.onDispose(async () => {
    await Promise.all([...adapters.values()].map(adapter => adapter.close()));
    adapters.clear();
  });
  for (const channel of DISTRIBUTION_CHANNELS) context.handle(channel, (event, input, trusted) => {
    const trace = randomUUID();
    if (!trusted()) return distributionFailure(trace, 'INVALID_SENDER', trace);
    const id = event.sender.id;
    let adapter = adapters.get(id);
    if (!adapter) {
      adapter = createDistributionPreviewAdapter(storage, context.environment.transport, history.currentExecution()?.sources);
      adapters.set(id, adapter);
    }
    return adapter.handle(channel, input, trusted, trace);
  });
}
