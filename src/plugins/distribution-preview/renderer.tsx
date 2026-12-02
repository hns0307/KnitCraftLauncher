import { useLauncher } from '../../ui/launcher-state.js';
import { DistributionPanel } from '../../ui/DistributionPanel.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Distribution() {
  const state = useLauncher();
  const { has } = useWorkbench();
  const instanceId = state.instances.find(item => item.instanceId === state.instanceId && item.state === 'ready')?.instanceId;
  return <DistributionPanel key={state.rootId + ':' + instanceId} enabled executionEnabled={has('distribution.execute.v1')}
    rootId={state.rootId} instanceId={instanceId} onTasks={() => { state.setPage('downloads'); void state.refreshGame(); }} />;
}

export default [
  { kind: 'tab', id: 'distribution', group: 'local', label: 'distributionTitle', order: 20,
    requires: ['distribution.preview.v1'], component: Distribution },
] satisfies readonly Contribution[];
