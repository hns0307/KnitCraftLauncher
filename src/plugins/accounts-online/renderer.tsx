import { useLauncher } from '../../ui/launcher-state.js';
import { OnlineAccountsPanel } from '../../ui/OnlineAccountsPanel.js';
import { useWorkbench } from '../../ui/plugins/context.js';
import type { Contribution, PageProps } from '../../ui/plugins/contracts.js';

function AccountCenter({ active }: PageProps) {
  const navigate = useLauncher(state => state.setPage);
  const { has, enabled, openSkin } = useWorkbench();
  return <OnlineAccountsPanel enabled={active} {...(has('skin.v1') && enabled('oucl.skin-center') ? { onOpenSkin: () => openSkin() } : {})}
    onUseAccount={() => { navigate('home'); }} />;
}

export default [
  { kind: 'tab', id: 'center', group: 'center', label: 'uiAccountCenter', order: 30, persistent: true,
    requires: ['accounts.online.v1'], component: AccountCenter },
] satisfies readonly Contribution[];
