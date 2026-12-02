import { MultiplayerCenter } from '../../ui/MultiplayerCenter.js';
import { useLauncher } from '../../ui/launcher-state.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Center() {
  const instances = useLauncher(state => state.instances);
  return <MultiplayerCenter enabled instanceNames={Object.fromEntries(instances.map(item => [item.instanceId, item.displayName]))} />;
}

export default [
  { kind: 'tab', id: 'center', group: 'center', label: 'uiMultiplayerCenter', order: 40,
    requires: ['multiplayer.v1'], component: Center },
] satisfies readonly Contribution[];
