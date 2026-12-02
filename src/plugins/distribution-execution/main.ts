import { randomUUID } from 'node:crypto';
import { DISTRIBUTION_EXECUTION_CHANNELS, distributionExecutionFailure } from '../../shared/contracts/distribution-execution.js';
import { DistributionExecutionAdapter } from '../../ipc/distribution-execution.js';
import { DistributionExecutionOwners } from '../../ipc/distribution-execution-owners.js';
import { configuredDistributionRuntime } from '../../main/distribution-runtime.js';
import { PluginHostError } from '../../main/plugin-host.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(context: PluginContext): Promise<void> {
  const config = configuredDistributionRuntime();
  if (!config) throw new PluginHostError('missing');
  const root = await context.require('storage').readInstallation();
  if (!root) throw new PluginHostError('missing');
  const history = context.require('distributionHistory');
  context.onDispose(() => history.disableExecution());
  const runtime = await history.enableExecution(root.data.rootId.toLowerCase(), context.environment.packaged('../native'), config);
  const owners = new DistributionExecutionOwners(() => new DistributionExecutionAdapter(runtime.backend.document()));
  context.whileBusy(() => runtime.backend.hasLiveWork());
  context.onDispose(() => owners.close());
  context.onOwnerRevoked(id => owners.revoke(id));
  for (const channel of DISTRIBUTION_EXECUTION_CHANNELS) context.handle(channel, (event, input, trusted) => {
    const trace = randomUUID();
    return trusted() ? owners.handle(event.sender.id, channel, input, trusted, trace)
      : distributionExecutionFailure(trace, 'INVALID_SENDER', trace);
  });
}
