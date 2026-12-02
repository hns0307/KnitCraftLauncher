import { InstanceFolders } from '../../ui/InstanceFolders.js';
import { useLauncher } from '../../ui/launcher-state.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Folders() {
  const { rootId, instances, instanceId } = useLauncher();
  const instance = instances.find(item => item.instanceId === instanceId);
  return instance?.state === 'ready' && <InstanceFolders key={rootId + ':' + instance.instanceId} instanceId={instance.instanceId} />;
}

export default [{ kind: 'slot', id: 'folders', slot: 'home.instance', order: 10, requires: ['instance-folders.v1'], component: Folders }] satisfies readonly Contribution[];
