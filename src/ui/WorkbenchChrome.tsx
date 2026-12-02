import { MESSAGES } from '../shared/locales/messages.js';
import { useLauncher } from './launcher-state.js';
import { useDesktop } from './desktop-state.js';
import { useWorkbench } from './plugins/context.js';
import type { HeaderProps } from './plugins/contracts.js';

export function loaderName(kind: string | undefined, version?: string): string {
  const brands: Record<string, string> = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
  const brand = kind ? brands[kind] : undefined;
  return brand && version ? brand + ' ' + version : MESSAGES.uiVanilla;
}

export function WorkbenchStatus() {
  const { status } = useWorkbench();
  return <span className="status" role="status" data-status={status}><i />{MESSAGES[status]}</span>;
}

export function OfficialHeader({ navigation }: HeaderProps) {
  const desktop = useDesktop();
  const appearance = desktop.preview ?? desktop.snapshot.appearance;
  return <header className="topbar">
    <div className="brand-lockup">
      <button className="sidebar-toggle secondary" aria-expanded={!appearance.sidebarCollapsed}
        aria-label={appearance.sidebarCollapsed ? MESSAGES.uiExpandSidebar : MESSAGES.uiCollapseSidebar}
        disabled={!desktop.loaded || desktop.busy} onClick={() => {
          void desktop.saveAppearance({ ...desktop.snapshot.appearance, sidebarCollapsed: !appearance.sidebarCollapsed }, true);
        }}>☰</button>
      {appearance.icon ? <img className="brand-custom-icon" src={appearance.icon} alt="" /> : <span className="brand-symbol">{MESSAGES.appName[0]}<span /></span>}
      <strong>{MESSAGES.appName}</strong><span className="brand-caption">{MESSAGES.uiBrandCaption}</span>
    </div>
    {navigation}
    <WorkbenchStatus />
  </header>;
}

export function OfficialSidebar() {
  const { status, has } = useWorkbench();
  const state = useLauncher();
  const ready = has('instances.v1');
  return <aside className="sidebar">
    <div className="sidebar-heading"><span>{MESSAGES.uiGames}</span><span className="count">{ready ? state.instances.length : '—'}</span></div>
    <div className="sidebar-list">
      {!ready ? <p className="sidebar-empty">{status === 'connecting' ? MESSAGES.connecting : MESSAGES.rootsUnavailable}</p>
        : state.instances.length === 0 ? <p className="sidebar-empty">{MESSAGES.uiNoGames}</p>
          : state.instances.map((item, index) => {
            const loader = state.instanceLoaders[item.instanceId];
            return <button className="instance-item" aria-pressed={state.instanceId === item.instanceId} title={item.displayName}
              key={item.instanceId} data-instance-id={item.instanceId} onClick={() => { state.selectInstance(item.instanceId); state.setPage('home'); }}>
              <span className={`instance-icon icon-${index % 3}`}>◈</span>
              <span><strong>{item.displayName}</strong><small>{item.mcVersionId} · {loaderName(loader?.kind, loader?.kind === 'vanilla' ? undefined : loader?.version)} · {item.state === 'ready'
                ? MESSAGES.stateReady : item.state === 'installing' ? MESSAGES.stateInstalling : item.state === 'needsRecovery'
                  ? MESSAGES.stageRecovery : item.state === 'cancelled' ? MESSAGES.stageCancelled : MESSAGES.stageFailed}</small></span>
              <span className="selected-dot" />
            </button>;
          })}
    </div>
    {state.rootId && !state.instancesComplete && <p className="sidebar-empty">{MESSAGES.instancesPartial}
      {' '}<button disabled={state.gameListBusy} onClick={() => { void state.loadMoreGame(); }}>{MESSAGES.instancesLoadMore}</button></p>}
    <button className="add-game secondary" onClick={() => {
      window.dispatchEvent(new Event('oucl:vanilla-downloads'));
      state.setPage('downloads');
    }}>＋ {MESSAGES.uiInstallGame}</button>
    <div className="sidebar-bottom"><span className="tiny-square" /><span>{MESSAGES.appName} <strong>0.5.0</strong></span><small>{MESSAGES.uiLocalLibrary}</small></div>
  </aside>;
}

export function OfficialFooter() {
  return <footer className="page-footer"><span>{MESSAGES.appName}</span><span>{MESSAGES.uiFooter}</span><span>0.5.0</span></footer>;
}
