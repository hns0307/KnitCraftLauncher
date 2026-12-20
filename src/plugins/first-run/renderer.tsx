import { openAccountSetup } from '../../ui/AccountsPanel.js';
import { openPreferences } from '../../ui/workspace-navigation.js';
import { FirstRunGuide } from '../../ui/FirstRunGuide.js';
import { openMinecraftDownloads, useLauncher } from '../../ui/launcher-state.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Guide() {
  const state = useLauncher();
  const { has } = useWorkbench();
  return <FirstRunGuide settings={state.settings} rootId={state.rootId} accounts={state.accounts} accountId={state.accountId}
    instanceId={state.instanceId} instances={state.instances} instancesComplete={state.instancesComplete}
    enabled={has('settings.v1') && has('accounts.v1')} installEnabled={has('catalog.v1') && has('instances.v1')}
    error={state.error ?? state.rootError ?? state.profileError}
    onOpenSettings={openPreferences}
    onOpenAccounts={openAccountSetup}
    onOpenInstall={openMinecraftDownloads}
    onRetry={async () => {
      useLauncher.setState({ error: undefined });
      await Promise.all([state.refreshRoots(), state.refreshProfiles(has('accounts.online.v1')), state.refreshSettings()]);
      await state.refreshGame();
    }} />;
}

export default [{ kind: 'slot', id: 'guide', slot: 'home.guide', component: Guide }] satisfies readonly Contribution[];
