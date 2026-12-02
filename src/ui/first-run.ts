import type { InstanceSummary } from '../shared/contracts/instances.js';
import type { SettingsSummary } from '../shared/contracts/profiles.js';
import type { LauncherAccount } from './launcher-state.js';

export interface FirstRunInput {
  settings: SettingsSummary | undefined;
  rootId: string | undefined;
  accounts: readonly LauncherAccount[];
  accountId: string | undefined;
  instances: readonly InstanceSummary[];
  instancesComplete: boolean;
}
export interface FirstRunStatus {
  loaded: boolean;
  rootSelected: boolean;
  accountSelected: boolean;
  javaRegistered: boolean;
  game: 'checking' | 'install' | 'installing' | 'ready';
  canContinue: boolean;
}

/** Projects existing selections without changing them or claiming that registered Java was revalidated. */
export function firstRunStatus(input: FirstRunInput): FirstRunStatus {
  const loaded = input.settings !== undefined;
  const rootSelected = loaded && input.rootId !== undefined;
  const accountSelected = loaded && input.accounts.some(account => account.accountId === input.accountId && account.ready);
  let game: FirstRunStatus['game'] = 'checking';
  if (rootSelected) {
    if (input.instances.some(instance => instance.state === 'ready')) game = 'ready';
    else if (input.instances.some(instance => instance.state === 'installing')) game = 'installing';
    else if (input.instancesComplete) game = 'install';
  }
  return { loaded, rootSelected, accountSelected, javaRegistered: input.settings?.javaId !== undefined,
    game, canContinue: accountSelected && game === 'ready' };
}
