import { SkinCenter } from '../../ui/SkinCenter.js';
import { useLauncher } from '../../ui/launcher-state.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Center() {
  const refreshProfiles = useLauncher(state => state.refreshProfiles);
  const { skinDraft } = useWorkbench();
  return window.oucl && <SkinCenter bridge={window.oucl} {...(skinDraft ? { draftPng: skinDraft } : {})}
    onAccountsChanged={refreshProfiles} />;
}

export default [
  { kind: 'tab', id: 'center', group: 'center', label: 'uiSkinCenter', order: 10,
    requires: ['skin.v1'], component: Center },
] satisfies readonly Contribution[];
