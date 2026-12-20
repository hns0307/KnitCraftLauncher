import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import bundled, { edition } from 'oucl:plugins/renderer';
import { MESSAGES } from '../shared/locales/messages.js';
import { DEFAULT_PLUGIN_APPEARANCE } from '../shared/contracts/plugins.js';
import type { Capability } from '../shared/plugins/manifest.js';
import { useLauncher } from './launcher-state.js';
import { useDesktop } from './desktop-state.js';
import { useGameSessions } from './LaunchControls.js';
import { activeTask } from './task-query.js';
import { WorkbenchContext, useWorkbench } from './plugins/context.js';
import { activeContributions, chooseWorkbench, itemsOf, pagesOf } from './plugins/registry.js';
import { PageRegion, PluginBoundary } from './plugins/regions.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { Icon, pageIcon } from './Icon.js';
import { QuickFind } from './QuickFind.js';
import { SidebarToggle } from './WorkbenchChrome.js';
import { themeVariables } from './themes.js';
import { openPreferences } from './workspace-navigation.js';
import { usePluginSession } from './plugins/use-plugin-session.js';

const fallbackEnabled = new Set(edition.enabledByDefault);

export function Workbench() {
  const { status, contributions, appearance, failed, fail, apply } = useWorkbench();
  const state = useLauncher();
  const desktop = useDesktop(value => value.preview ?? value.snapshot.appearance);
  const { header: Header, sidebar: Sidebar, footer: Footer, layout, id } = chooseWorkbench(contributions, appearance, failed);
  const official = chooseWorkbench(contributions, DEFAULT_PLUGIN_APPEARANCE, failed);
  const pages = pagesOf(contributions).filter(item =>
    item.route !== 'tools' || itemsOf(contributions, 'tab').some(tab => tab.group !== 'downloads' && !failed.has(tab.id)));
  const current = pages.find(item => item.route === state.page) ?? pages.find(item => item.route === 'home');
  const route = current?.route ?? 'home';
  const active = state.tasks.filter(activeTask).length;
  const recovery = state.tasks.filter(task => task.state === 'needsRecovery').length;
  const showRecovery = failed.size > 0 || appearance.theme !== null || appearance.workbench !== null || Object.keys(appearance.pages).length > 0;
  const [restoreError, setRestoreError] = useState(false);
  const main = useRef<HTMLElement>(null);
  const previous = useRef(route);
  const hasAppearance = itemsOf(contributions, 'slot').some(slot => slot.id === 'oucl.appearance.editor' && !failed.has(slot.id));
  const isOfficial = id === official.id;
  useLayoutEffect(() => {
    if (previous.current === route) return;
    previous.current = route;
    if (!main.current) return;
    main.current.scrollTop = 0;
    if (route !== 'tasks' && document.activeElement?.closest('[hidden]')) main.current.focus({ preventScroll: true });
  }, [route]);
  const navigation = <nav className="top-nav" aria-label={MESSAGES.uiNavigation}>
    {pages.filter(page => !page.hidden).map(page => <button key={page.id} data-page={page.route}
      aria-current={route === page.route ? 'page' : undefined} title={MESSAGES[page.label]} onClick={() => {
        if (main.current) main.current.scrollTop = 0;
        state.setPage(page.route);
      }}>{isOfficial && <Icon name={pageIcon(page.route)} size={20} />}<span>{MESSAGES[page.label]}</span></button>)}
  </nav>;

  useEffect(() => {
    if (state.page !== route && status !== 'connecting') state.setPage(route);
  }, [route, state.page, state.setPage, status]);

  return <div className={`app-shell ${desktop.sidebarCollapsed ? 'sidebar-collapsed' : ''} density-${desktop.density} ${layout ?? ''}`}
    data-workbench={id} data-route={route}>
    <button className="skip-navigation" onClick={() => { main.current?.focus(); }}>{W.focusPage}</button>
    <PluginBoundary key={id + '.header'} id={id} fail={fail} fallback={<official.header navigation={navigation} />}>
      <Header navigation={navigation} />
    </PluginBoundary>
    <div className="workspace">
      <PluginBoundary key={id + '.sidebar'} id={id} fail={fail} fallback={<official.sidebar />}><Sidebar /></PluginBoundary>
      <main className="main-content" ref={main} tabIndex={-1} aria-labelledby="page-title">
        {showRecovery && <div className="workbench-recovery">
          <button className="secondary" data-plugin-recovery onClick={() => {
            void apply({ kind: 'restore' }).then(error => { setRestoreError(!!error); });
          }}>{MESSAGES.pluginRestore}</button>
          {failed.size > 0 && <span role="status">{MESSAGES.pluginFallback}</span>}
          {restoreError && <span role="alert">{MESSAGES.unavailable}</span>}
        </div>}
        <div className="page-heading">
          {isOfficial && <SidebarToggle />}
          <div className="page-title">
            {current && <h1 id="page-title">{MESSAGES[current.label]}</h1>}
            {!isOfficial && current?.subtitle && <p>{MESSAGES[current.subtitle]}</p>}
          </div>
          {state.rootId && (active > 0 || recovery > 0 || !state.tasksComplete) && <button className="task-pill"
            title={MESSAGES.taskLoadedActive + ' ' + active + ' · ' + MESSAGES.taskRecoveryCount + ' ' + recovery
              + (state.tasksComplete ? '' : ' · ' + MESSAGES.taskListPartial)}
            onClick={() => { state.setPage('tasks'); }}>
            <Icon name="tasks" size={16} />
            {active > 0 && <span>{W.active} {active}</span>}{recovery > 0 && <span>{W.recover} {recovery}</span>}
            {!state.tasksComplete && <span>{state.gameListBusy ? W.checkingTasks : W.partial}</span>}
          </button>}
          <QuickFind pages={pages} />
          {hasAppearance && <button className="theme-shortcut icon-button" title={W.chooseTheme} aria-label={W.chooseTheme}
            onClick={() => { openPreferences('appearance'); }}><Icon name="palette" size={20} /></button>}
        </div>
        {status === 'disconnected' && <p className="error-banner" role="alert">{MESSAGES.unavailable}</p>}
        {pages.filter(page => page.route !== 'tasks').map(page => <PageRegion key={page.id} route={page.route} active={route === page.route} />)}
        <PageRegion route="tasks" active={route === 'downloads' || route === 'tasks'} />
        <PluginBoundary key={id + '.footer'} id={id} fail={fail} fallback={<official.footer />}><Footer /></PluginBoundary>
      </main>
    </div>
  </div>;
}

/** Owns shared page state and subscriptions for all bundled presentations. */
export function App() {
  const { status, capabilities, snapshot, apply } = usePluginSession();
  const state = useLauncher();
  const { load, snapshot: desktop, preview } = useDesktop();
  const desktopAppearance = preview ?? desktop.appearance;
  const [tool, setTool] = useState('workspace');
  const [skinDraft, setSkinDraft] = useState<Uint8Array>();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const appearance = snapshot?.appearance ?? DEFAULT_PLUGIN_APPEARANCE;
  const available = useMemo(() => new Set(capabilities), [capabilities]);
  const enabled = useMemo(() => snapshot ? new Set(snapshot.plugins.filter(plugin => plugin.state === 'enabled').map(plugin => plugin.id))
    : fallbackEnabled, [snapshot]);
  // A damaged settings store still needs a working official layout and recovery entrance.
  const contributions = useMemo(() => activeContributions(bundled, new Set([...enabled, 'oucl.workbench']), available), [enabled, available]);
  const sessions = useGameSessions(available.has('game.v1'), state.rootId);

  useEffect(() => { void load(); }, [load]);
  useLayoutEffect(() => {
    const palette = itemsOf(contributions, 'theme').find(item => item.id === appearance.theme)?.palette;
    const { id, variables } = themeVariables(desktopAppearance, palette);
    document.documentElement.dataset.theme = id;
    for (const [key, value] of Object.entries(variables)) document.documentElement.style.setProperty('--' + key, value);
  }, [appearance.theme, contributions, desktopAppearance]);
  useEffect(() => {
    // Keep a user-selected history cursor while the app polls current work.
    const refresh = (): void => { if (!document.hidden && !useLauncher.getState().historyBrowsing) void state.refreshGame(); };
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [state.rootId, state.refreshGame]);

  function openTool(id: string): void { setTool(id); state.setPage('tools'); }
  return <WorkbenchContext.Provider value={{
    status, has: (capability: Capability) => available.has(capability), enabled: id => enabled.has(id),
    contributions, failed, appearance, snapshot, sessions, tool, openTool, skinDraft,
    openSkin(png) { if (png) setSkinDraft(png); openTool('oucl.skin-center.center'); },
    fail(id) { setFailed(previous => previous.has(id) ? previous : new Set([...previous, id])); },
    async apply(action) {
      const error = await apply(action);
      if (!error && action.kind === 'restore') setFailed(new Set());
      if (!error && action.kind === 'enable' && action.enabled) {
        setFailed(previous => new Set([...previous].filter(id => !id.startsWith(action.id + '.'))));
      }
      return error;
    },
  }}><Workbench /></WorkbenchContext.Provider>;
}
