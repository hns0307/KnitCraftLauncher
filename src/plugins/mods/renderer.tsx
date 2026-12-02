import { ModPanel } from '../../ui/ModPanel.js';
import { useLauncher } from '../../ui/launcher-state.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function InstanceMods() {
  const state = useLauncher();
  const { has } = useWorkbench();
  const instance = state.instances.find(item => item.instanceId === state.instanceId);
  return instance && <ModPanel key={state.rootId + ':' + instance.instanceId} instance={instance} enabled
    rootId={state.rootId} targetsEnabled={has('task-targets.v1')} maintenanceEnabled={has('mods-maintenance-preview.v1')} />;
}

export default [{ kind: 'slot', id: 'mods', slot: 'home.after', requires: ['mods.v1'], component: InstanceMods }] satisfies readonly Contribution[];
