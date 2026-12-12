import { INTEGRITY_CAPABILITY } from '../../shared/contracts/instance-integrity.js';
import { InstanceOverview } from '../../ui/InstanceOverview.js';
import { useLauncher } from '../../ui/launcher-state.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Overview() {
  const state = useLauncher();
  const { has, sessions, status } = useWorkbench();
  const instance = state.instances.find(item => item.instanceId === state.instanceId);
  return instance && <InstanceOverview key={state.rootId + ':' + instance.instanceId} instance={instance} rootId={state.rootId}
    integrityEnabled={status === 'connected' && has(INTEGRITY_CAPABILITY) && state.instanceLoaders[instance.instanceId]?.kind === 'vanilla'}
    targetsEnabled={has('task-targets.v1')} sessions={sessions} tasks={state.tasks} onOpenTasks={() => { state.setPage('tasks'); }} />;
}

export default [{ kind: 'slot', id: 'overview', slot: 'home.instance', component: Overview }] satisfies readonly Contribution[];
