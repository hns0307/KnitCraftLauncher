import { InstanceContractError } from '../../shared/contracts/instances.js';
import { DistributionObservationOwner, observeDistribution } from '../../main/distribution-observation.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const observation = new DistributionObservationOwner(context.environment.userData, context.require('storage'));
  context.provide('distributionHistory', observation);
  context.onDispose(() => observation.close());
  context.registerTasks(['distribution-install'], {
    get: (root, id) => observeDistribution(() => observation.get(root, id)),
    list: root => observeDistribution(() => observation.list(root)),
    cancel: (root, id) => observation.cancel(root, id, observation.currentExecution(),
      () => Promise.reject(new InstanceContractError('TASK_NOT_FOUND'))),
  });
}
