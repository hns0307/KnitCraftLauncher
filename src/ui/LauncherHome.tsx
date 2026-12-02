import { MESSAGES } from '../shared/locales/messages.js';
import { openMinecraftDownloads, useLauncher } from './launcher-state.js';
import { useDesktop } from './desktop-state.js';
import { AccountsPanel } from './AccountsPanel.js';
import { Avatar } from './Avatar.js';
import { LaunchControls } from './LaunchControls.js';
import { overviewSession } from './instance-overview.js';
import { useWorkbench } from './plugins/context.js';
import { PluginSlot } from './plugins/regions.js';
import { loaderName } from './WorkbenchChrome.js';

/** Uses the same public launch controls in either bundled home page. */
export function PlayerLaunchPanel({ avatar = true, showInstance = false }: { avatar?: boolean; showInstance?: boolean }) {
  const state = useLauncher();
  const { sessions, has, openTool } = useWorkbench();
  const account = state.accounts.find(item => item.accountId === state.accountId);
  const instance = state.instances.find(item => item.instanceId === state.instanceId);
  return <aside className="panel character-card">
    <div className="character-top"><span className="eyebrow">PLAYER PROFILE</span>
      <span className="tag">{account?.kind === 'microsoft' ? MESSAGES.uiMicrosoft : account?.kind === 'yggdrasil' ? MESSAGES.uiYggdrasil : MESSAGES.uiOffline}</span></div>
    {avatar && <div className="avatar-stage"><Avatar /><div className="avatar-grid" /></div>}
    <div className="launch-identity">
      {showInstance && instance && <div className="launch-instance">
        <span className="field-label">{MESSAGES.uiSelectedGame}</span>
        <strong title={instance.displayName}>{instance.displayName}</strong>
      </div>}
      <div className="player-name">
        <h2 title={account?.displayName}>{account?.displayName ?? MESSAGES.uiGuest}</h2>
        <span>{account?.gameName ?? MESSAGES.uiChooseProfile}</span>
      </div>
    </div>
    <div className="launch-accounts">
      <AccountsPanel enabled={has('accounts.v1')} {...(has('accounts.online.v1') ? { onManage: () => openTool('oucl.accounts-online.center') } : {})} />
    </div>
    {instance?.state === 'ready'
      ? <LaunchControls key={`${state.rootId}:${instance.instanceId}`} instance={instance}
        accountId={account?.ready ? account.accountId : undefined} current={overviewSession(instance.instanceId, sessions)} />
      : state.instanceId && <button className="primary" disabled>{MESSAGES.launchGame}</button>}
    {instance?.state === 'ready' && !state.accountId && <span className="storage-note">{MESSAGES.chooseAccountFirst}</span>}
  </aside>;
}

export function InstanceLaunchPanel() {
  const state = useLauncher();
  const { status, has } = useWorkbench();
  const appearance = useDesktop(data => data.preview ?? data.snapshot.appearance);
  const instance = state.instances.find(item => item.instanceId === state.instanceId);
  const loader = instance && state.instanceLoaders[instance.instanceId];
  const rootUnavailable = !state.rootId && state.roots.some(root => !root.available);
  const selectionMissing = !instance && !!state.instanceId;
  const confirmedEmpty = state.instancesComplete && state.instances.length === 0;
  return <section className="panel selected-instance" style={{ order: appearance.homeOrder.indexOf('game') }}>
    <div className="section-heading"><h2>{MESSAGES.uiSelectedGame}</h2><span className="tag">
      {loaderName(loader?.kind, loader?.kind === 'vanilla' ? undefined : loader?.version)}</span></div>
    {selectionMissing && <p role="status">{state.instancesComplete || state.gameListError || status === 'disconnected'
      ? MESSAGES.selectedInstanceUnavailable : MESSAGES.checkingSelectedInstance}</p>}
    {instance ? <>
      <h3>{instance.displayName}</h3>
      <div className="instance-facts"><span><small>{MESSAGES.uiGameVersion}</small><strong>{instance.mcVersionId}</strong></span></div>
      {instance.state !== 'ready' && <p role="status">{MESSAGES.selectedInstanceUnavailable}</p>}
      <PluginSlot name="home.instance" />
    </> : selectionMissing && !confirmedEmpty ? null
      : !has('instances.v1') ? <p role="status">{status === 'connecting' ? MESSAGES.connecting : MESSAGES.rootsUnavailable}</p>
      : rootUnavailable ? <p role="status">{MESSAGES.rootUnavailable}</p>
      : state.rootId && !state.instancesComplete ? <p role="status">{MESSAGES[state.gameListError ?? 'instancesPartial']}</p>
      : <div className="empty-state">
        <h3>{MESSAGES.uiStartHere}</h3><p>{MESSAGES[state.rootId ? 'uiFirstInstall' : 'chooseRootFirst']}</p>
        {state.rootId
          ? <button disabled={!has('catalog.v1')} onClick={openMinecraftDownloads}>{MESSAGES.uiInstallMinecraft}</button>
          : <button onClick={() => { state.setPage('settings'); }}>{MESSAGES.chooseStorage}</button>}
      </div>}
  </section>;
}

export function LauncherHome() {
  const appearance = useDesktop(data => data.preview ?? data.snapshot.appearance);
  return <>
    <PluginSlot name="home.guide" />
    <div className={`home-layout launcher-home-layout layout-${appearance.layout}`}>
      <section className="home-main">
        <div className="adventure-card" style={{ order: appearance.homeOrder.indexOf('banner') }} hidden={appearance.homeHidden.includes('banner')}>
          <div className="adventure-content"><span className="tag light">MINECRAFT JAVA EDITION</span>
            <h2>{MESSAGES.uiAdventureTitle}</h2><p>{MESSAGES.uiAdventureSubtitle}</p></div>
          <div className="landscape" aria-hidden="true"><i /><i /><i /><i /><span /></div>
        </div>
        <InstanceLaunchPanel />
        <PluginSlot name="home.cards" />
      </section>
      <PlayerLaunchPanel showInstance />
    </div>
    <PluginSlot name="home.after" />
  </>;
}
