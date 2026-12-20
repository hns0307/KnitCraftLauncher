import { MESSAGES } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { openMinecraftDownloads, useLauncher } from './launcher-state.js';
import { useDesktop } from './desktop-state.js';
import { AccountsPanel } from './AccountsPanel.js';
import { Avatar } from './Avatar.js';
import { Icon } from './Icon.js';
import { Landscape } from './Landscape.js';
import { LaunchControls } from './LaunchControls.js';
import { overviewSession } from './instance-overview.js';
import { useWorkbench } from './plugins/context.js';
import { itemsOf } from './plugins/registry.js';
import { PluginSlot } from './plugins/regions.js';
import { themeId } from './themes.js';
import { loaderName } from './WorkbenchChrome.js';
import { openPreferences } from './workspace-navigation.js';

function Profile({ avatar }: { avatar: boolean }) {
  const { has, openTool } = useWorkbench();
  const { accounts, accountId } = useLauncher();
  const account = accounts.find(item => item.accountId === accountId);
  return <>
    <div className="section-heading"><h3><Icon name="user" />{W.launchProfile}</h3>
      {account && <span className="tag">{account.kind === 'microsoft' ? MESSAGES.uiMicrosoft :
        account.kind === 'yggdrasil' ? MESSAGES.uiYggdrasil : MESSAGES.uiOffline}</span>}
    </div>
    <div className="launch-identity">
      {avatar && <div className="avatar-stage"><Avatar /></div>}
      <div className="player-name">
        <h2 title={account?.displayName}>{account?.displayName ?? MESSAGES.uiGuest}</h2>
        <span title={account?.gameName}>{account?.gameName || MESSAGES.uiChooseProfile}</span>
      </div>
    </div>
    <div className="launch-accounts">
      <AccountsPanel enabled={has('accounts.v1')} {...(has('accounts.online.v1') ? { onManage: () => { openTool('oucl.accounts-online.center'); } } : {})} />
    </div>
  </>;
}

/** Keep the real task subscription and force-stop confirmation tied to the selected game. */
function GameActions() {
  const state = useLauncher();
  const { sessions } = useWorkbench();
  const account = state.accounts.find(item => item.accountId === state.accountId);
  const instance = state.instances.find(item => item.instanceId === state.instanceId);
  if (instance?.state !== 'ready') return state.instanceId
    ? <button className="primary" disabled><Icon name="play" />{MESSAGES.launchGame}</button> : null;
  return <>
    <LaunchControls key={`${state.rootId}:${instance.instanceId}`} instance={instance}
      accountId={account?.ready ? account.accountId : undefined} current={overviewSession(instance.instanceId, sessions)} />
    {!account?.ready && <p className="storage-note">{MESSAGES.chooseAccountFirst}</p>}
  </>;
}

/** Also used by the optional bundled campus home. */
export function PlayerLaunchPanel({ avatar = true, showInstance = false }: { avatar?: boolean; showInstance?: boolean }) {
  const { instances, instanceId } = useLauncher();
  const instance = instances.find(item => item.instanceId === instanceId);
  return <aside className="panel character-card">
    {showInstance && instance && <div className="launch-instance"><span className="field-label">{MESSAGES.uiSelectedGame}</span>
      <strong title={instance.displayName}>{instance.displayName}</strong></div>}
    <Profile avatar={avatar} />
    <GameActions />
  </aside>;
}

function EmptyLibrary() {
  const state = useLauncher();
  const { status, has } = useWorkbench();
  const missing = !!state.instanceId;
  const confirmedEmpty = state.instancesComplete && state.instances.length === 0;
  if (missing && !confirmedEmpty) return <p role="status">{MESSAGES[state.instancesComplete || state.gameListError || status === 'disconnected'
    ? 'selectedInstanceUnavailable' : 'checkingSelectedInstance']}</p>;
  if (!has('instances.v1')) return <p role="status">{status === 'connecting' ? MESSAGES.connecting : MESSAGES.rootsUnavailable}</p>;
  if (state.rootError) return <p role="alert">{MESSAGES[state.rootError]}</p>;
  if (state.rootId && !state.instancesComplete) return <p role="status">{MESSAGES[state.gameListError ?? 'instancesPartial']}</p>;
  const unavailable = !state.rootId && state.roots.some(root => !root.available);
  return <div className="empty-state">
    {missing && <p role="status">{MESSAGES.selectedInstanceUnavailable}</p>}
    <h2>{W.welcome}</h2>
    <p>{unavailable ? MESSAGES.rootUnavailable : state.rootId ? W.chooseVersion : W.chooseRoot}</p>
    {state.rootId
      ? <button disabled={!has('catalog.v1')} onClick={openMinecraftDownloads}><Icon name="downloads" />{MESSAGES.uiInstallMinecraft}</button>
      : <button onClick={() => { openPreferences('storage'); }}><Icon name="folder" />{MESSAGES.chooseStorage}</button>}
  </div>;
}

export function InstanceLaunchPanel() {
  const { instances, instanceId, instanceLoaders } = useLauncher();
  const appearance = useDesktop(data => data.preview ?? data.snapshot.appearance);
  const instance = instances.find(item => item.instanceId === instanceId);
  const loader = instance && instanceLoaders[instance.instanceId];
  return <section className="panel selected-instance" style={{ order: appearance.homeOrder.indexOf('game') }}>
    <div className="section-heading"><h2><Icon name="cube" />{MESSAGES.uiSelectedGame}</h2>
      {instance && <span className="tag">{loaderName(loader?.kind, loader?.kind === 'vanilla' ? undefined : loader?.version)}</span>}
    </div>
    {instance ? <>
      <div className="instance-title"><h3>{instance.displayName}</h3><span>{instance.mcVersionId}</span></div>
      {instance.state !== 'ready' && <p role="status">{MESSAGES.selectedInstanceUnavailable}</p>}
      <PluginSlot name="home.instance" />
    </> : <EmptyLibrary />}
  </section>;
}

/** Expose the bundled website and skin tools only when their real tab is available. */
function HomeShortcuts() {
  const { contributions, failed, openTool } = useWorkbench();
  const tools = itemsOf(contributions, 'tab').filter(tab => tab.group === 'center' && !failed.has(tab.id)
    && (tab.label === 'uiSkinCenter' || tab.label === 'uiWebCenter'));
  if (!tools.length) return null;
  return <nav className="panel home-shortcuts" aria-label={W.quickAccess}>
    <h3>{W.quickAccess}</h3>
    {tools.map(tab => <button key={tab.id} className="shortcut" onClick={() => { openTool(tab.id); }}>
      <span className="step-icon"><Icon name={tab.label === 'uiWebCenter' ? 'globe' : 'palette'} /></span>
      <span><strong>{MESSAGES[tab.label]}</strong><small>{tab.label === 'uiWebCenter' ? W.webHint : W.skinHint}</small></span>
      <Icon name="arrow" size={16} />
    </button>)}
  </nav>;
}

export function LauncherHome() {
  const appearance = useDesktop(data => data.preview ?? data.snapshot.appearance);
  const { instances, instanceId, instanceLoaders } = useLauncher();
  const instance = instances.find(item => item.instanceId === instanceId);
  const loader = instance && instanceLoaders[instance.instanceId];
  const scene = themeId(appearance);
  const hidden = appearance.homeHidden.includes('banner');
  return <>
    <div className={`home-layout launcher-home-layout layout-${appearance.layout}`}>
      <section className={`character-card launch-banner${hidden ? ' no-art' : ' adventure-card'}`}
        style={{ order: hidden ? -1 : appearance.homeOrder.indexOf('banner') }}>
        {!hidden && <Landscape theme={scene === 'custom' ? 'forest' : scene} />}
        <div className="adventure-content">
          <span className="eyebrow"><Icon name="cube" size={16} />{W.javaEdition}</span>
          {instance ? <div className="launch-instance">
            <h2><strong title={instance.displayName}>{instance.displayName}</strong></h2>
            <p>{instance.mcVersionId} <span>·</span> {loaderName(loader?.kind, loader?.kind === 'vanilla' ? undefined : loader?.version)}</p>
          </div> : <div className="selected-instance"><EmptyLibrary /></div>}
          <GameActions />
        </div>
      </section>
      <div className="home-deck" style={{ order: appearance.homeOrder.indexOf('game') }}>
        <div className="profile-column">
          <aside className="panel player-card"><Profile avatar /></aside>
          {instance && <HomeShortcuts />}
        </div>
        <section className="home-main">
          <PluginSlot name="home.guide" />
          {instance ? <InstanceLaunchPanel /> : <HomeShortcuts />}
        </section>
      </div>
      <PluginSlot name="home.cards" />
    </div>
    <PluginSlot name="home.after" />
  </>;
}
