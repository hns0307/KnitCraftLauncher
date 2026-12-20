import type { KeyboardEvent } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import type { InstanceLoaderIdentity } from '../shared/contracts/instances-v2.js';
import { PRODUCT } from '../shared/product.js';
import { openMinecraftDownloads, useLauncher } from './launcher-state.js';
import { useDesktop } from './desktop-state.js';
import { useWorkbench } from './plugins/context.js';
import type { HeaderProps } from './plugins/contracts.js';
import { Icon, KnitMark } from './Icon.js';

const LOADER_NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' } as const;

/** The fast v1 list has no loader field. Only v2 can identify a vanilla game. */
export function loaderName(kind: InstanceLoaderIdentity['kind'] | undefined, version?: string): string {
  if (!kind) return W.loaderUnconfirmed;
  if (kind === 'vanilla') return MESSAGES.uiVanilla;
  return LOADER_NAMES[kind] + (version ? ' ' + version : '');
}

export function WorkbenchStatus() {
  const { status } = useWorkbench();
  return <span className="status" role="status" data-status={status} title={MESSAGES[status]}><i />{status === 'disconnected' ? W.offline : status === 'connected' ? W.servicesReady : MESSAGES[status]}</span>;
}

export function SidebarToggle() {
  const desktop = useDesktop();
  const appearance = desktop.preview ?? desktop.snapshot.appearance;
  const label = appearance.sidebarCollapsed ? MESSAGES.uiExpandSidebar : MESSAGES.uiCollapseSidebar;
  return <button className="sidebar-toggle icon-button" aria-expanded={!appearance.sidebarCollapsed} aria-label={label} title={label}
    disabled={!desktop.loaded || desktop.busy} onClick={() => {
      void desktop.saveAppearance({ ...desktop.snapshot.appearance, sidebarCollapsed: !appearance.sidebarCollapsed }, true);
    }}><Icon name="sidebar" size={20} /></button>;
}

export function OfficialHeader({ navigation }: HeaderProps) {
  const appearance = useDesktop(data => data.preview ?? data.snapshot.appearance);
  const setPage = useLauncher(state => state.setPage);
  const tasks = useLauncher(state => state.page === 'tasks');
  return <header className="topbar">
    <div className="brand-lockup" title={PRODUCT.name}>
      {appearance.icon ? <img className="brand-custom-icon" src={appearance.icon} alt="" /> : <KnitMark />}
      <div><strong>{PRODUCT.edition === 'campus' ? PRODUCT.name : W.brand}</strong>
        <span className="brand-caption">{PRODUCT.edition === 'campus' ? MESSAGES.uiBrandCaption : W.edition}</span></div>
    </div>
    {navigation}
    <button className="task-link" data-page="tasks" title={W.tasks} aria-current={tasks ? 'page' : undefined}
      onClick={() => { setPage('tasks'); }}><Icon name="tasks" size={20} /><span>{W.tasks}</span></button>
  </header>;
}

/** Keep even very large libraries a single Tab stop. Arrows move focus, Enter selects. */
function browseLibrary(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const button = event.currentTarget;
  const entries = button.parentElement?.querySelectorAll<HTMLButtonElement>('.instance-item');
  if (!entries?.length) return;
  const index = [...entries].indexOf(button);
  let next: number;
  switch (event.key) {
    case 'ArrowUp': next = Math.max(0, index - 1); break;
    case 'ArrowDown': next = Math.min(entries.length - 1, index + 1); break;
    case 'Home': next = 0; break;
    case 'End': next = entries.length - 1; break;
    default: return;
  }
  event.preventDefault();
  entries[next]?.focus();
}

export function OfficialSidebar() {
  const { status, has } = useWorkbench();
  const state = useLauncher();
  const ready = has('instances.v1');
  const tabStop = state.instances.find(item => item.instanceId === state.instanceId) ?? state.instances[0];
  const incomplete = state.rootId && !state.instancesComplete;
  return <aside className="sidebar" aria-label={W.library}>
    <div className="sidebar-heading"><span>{W.library}</span><span className="count">{ready ? state.instances.length : '—'}{incomplete && '+'}</span></div>
    <div className="sidebar-list" role="group" aria-label={W.library}>
      {!ready ? <p className="sidebar-empty" role="status">{status === 'connecting' ? MESSAGES.connecting : MESSAGES.rootsUnavailable}</p>
        : state.instances.length === 0 ? <p className="sidebar-empty" role="status">
          {state.gameListError ? MESSAGES[state.gameListError] : incomplete ? W.libraryLoading : W.emptyLibrary}</p>
          : state.instances.map((item, index) => {
            const loader = state.instanceLoaders[item.instanceId];
            const condition = item.state === 'ready' ? MESSAGES.stateReady : item.state === 'installing' ? MESSAGES.stateInstalling
              : item.state === 'needsRecovery' ? MESSAGES.stageRecovery : item.state === 'cancelled' ? MESSAGES.stageCancelled : MESSAGES.stageFailed;
            const detail = item.mcVersionId + ' · ' + loaderName(loader?.kind);
            return <button className="instance-item" aria-pressed={state.instanceId === item.instanceId}
              title={item.displayName + ' · ' + detail + ' · ' + condition} key={item.instanceId} data-instance-id={item.instanceId}
              data-state={item.state} aria-keyshortcuts="ArrowUp ArrowDown Home End"
              tabIndex={item === tabStop ? 0 : -1} onKeyDown={browseLibrary} onClick={() => {
                state.selectInstance(item.instanceId); state.setPage('home');
                const main = document.querySelector('main');
                if (main) main.scrollTop = 0;
              }}>
              <span className={`instance-icon icon-${index % 3}`}><Icon name="cube" /></span>
              <span><strong>{item.displayName}</strong><small>{item.state === 'ready' ? detail : condition}</small></span>
              <span className="selected-dot" />
            </button>;
          })}
      {incomplete && <p className="library-more"><span>{MESSAGES.instancesPartial}</span>
        <button className="text-button" disabled={state.gameListBusy} onClick={() => { void state.loadMoreGame(); }}
          aria-label={MESSAGES.instancesLoadMore} title={MESSAGES.instancesLoadMore}><Icon name="more" /><span>{MESSAGES.instancesLoadMore}</span></button></p>}
    </div>
    <button className="add-game secondary" onClick={openMinecraftDownloads} title={MESSAGES.uiInstallGame}>
      <Icon name="plus" /><span>{MESSAGES.uiInstallGame}</span>
    </button>
    <div className="sidebar-bottom"><WorkbenchStatus /><small>v0.5.0</small></div>
  </aside>;
}

export function OfficialFooter() {
  return <footer className="page-footer"><span>{MESSAGES.appName}</span><span>{MESSAGES.uiBrandCaption}</span></footer>;
}
