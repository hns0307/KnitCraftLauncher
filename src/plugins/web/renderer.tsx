import { WebExtensions } from '../../ui/WebExtensions.js';
import { useLauncher } from '../../ui/launcher-state.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Center() {
  const instances = useLauncher(state => state.instances);
  const { has, enabled, openSkin } = useWorkbench();
  return <WebExtensions enabled instances={instances} resourcesEnabled={has('resources.v1')}
    {...(has('skin.v1') && enabled('oucl.skin-center') ? { onSkinDraft: openSkin } : {})} />;
}

export default [
  { kind: 'tab', id: 'center', group: 'center', label: 'uiWebCenter', order: 20,
    requires: ['web-extensions.v1'], component: Center },
] satisfies readonly Contribution[];
