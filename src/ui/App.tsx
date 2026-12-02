import { useEffect, useMemo, useState } from 'react';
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
  const navigation = <nav className="top-nav" aria-label={MESSAGES.uiNavigation}>
    {pages.filter(page => !page.hidden).map(page => <button key={page.id} data-page={page.route}
      aria-current={route === page.route ? 'page' : undefined} onClick={() => { state.setPage(page.route); }}>{MESSAGES[page.label]}</button>)}
  </nav>;

  useEffect(() => {
    if (state.page !== route && status !== 'connecting') state.setPage(route);
  }, [route, state.page, state.setPage, status]);

  return <div className={`app-shell ${desktop.sidebarCollapsed ? 'sidebar-collapsed' : ''} density-${desktop.density} ${layout ?? ''}`}
    data-workbench={id}>
    <PluginBoundary key={id + '.header'} id={id} fail={fail} fallback={<official.header navigation={navigation} />}>
      <Header navigation={navigation} />
    </PluginBoundary>
    <div className="workspace">
      <PluginBoundary key={id + '.sidebar'} id={id} fail={fail} fallback={<official.sidebar />}><Sidebar /></PluginBoundary>
      <main className="main-content">
        {showRecovery && <div className="workbench-recovery">
          <button className="secondary" data-plugin-recovery onClick={() => {
            void apply({ kind: 'restore' }).then(error => { setRestoreError(!!error); });
          }}>{MESSAGES.pluginRestore}</button>
          {failed.size > 0 && <span role="status">{MESSAGES.pluginFallback}</span>}
          {restoreError && <span role="alert">{MESSAGES.unavailable}</span>}
        </div>}
        <div className="page-heading"><div>
          {current && <h1>{MESSAGES[current.label]}</h1>}
          {current?.subtitle && <p>{MESSAGES[current.subtitle]}</p>}
        </div>
          {state.rootId && (active > 0 || recovery > 0 || !state.tasksComplete) && <button className="task-pill"
            onClick={() => { state.setPage('tasks'); }}>
            {MESSAGES.taskLoadedActive} {active} · {MESSAGES.taskRecoveryCount} {recovery}{!state.tasksComplete && <> · {MESSAGES.taskListPartial}</>}
          </button>}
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
  useEffect(() => {
    const palette = itemsOf(contributions, 'theme').find(item => item.id === appearance.theme)?.palette;
    const variables = { green: desktopAppearance.accent, page: desktopAppearance.background, surface: desktopAppearance.surface,
      ink: desktopAppearance.ink, ...palette };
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
