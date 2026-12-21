// Used only by scripts/build-workspace-preview.mjs. The standalone preview has
// no preload, native window, login, file picker, fetch or game executable.
import type { LauncherBridge } from '../../src/shared/contracts/handshake.js';
import type { AccountSummary, SettingsSummary } from '../../src/shared/contracts/profiles.js';
import type { InstanceData, InstanceSummary, TaskSnapshot } from '../../src/shared/contracts/instances.js';
import type { InstanceLoaderIdentity } from '../../src/shared/contracts/instances-v2.js';
import type { SessionSnapshot } from '../../src/shared/contracts/game.js';
import type { DesktopSnapshot } from '../../src/shared/contracts/desktop.js';
import type { WebSnapshot } from '../../src/shared/contracts/web-extensions.js';
import { DEFAULT_APPEARANCE, isAppearance, desktopFailure } from '../../src/shared/contracts/desktop.js';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../../src/shared/contracts/download-preferences.js';
import { resourceFailure } from '../../src/shared/contracts/resources.js';
import { gameFailure } from '../../src/shared/contracts/game.js';
import { instanceFailure } from '../../src/shared/contracts/instances.js';
import { webFailure } from '../../src/shared/contracts/web-extensions.js';
import { skinFailure } from '../../src/shared/contracts/skin.js';

const uuid = () => crypto.randomUUID();
const success = <T>(data: T) => ({ contractVersion: 1, ok: true, requestId: uuid(), data } as const);
const scenario = document.querySelector<HTMLSelectElement>('#preview-scene')!;
scenario.value = ['#empty', '#retry', '#progress'].includes(location.hash) ? location.hash.slice(1) : 'ready';
scenario.addEventListener('change', () => { location.hash = scenario.value; });
window.addEventListener('hashchange', () => { location.reload(); });
const themeKey = 'knitcraft.standalone-preview.appearance.v1';
const desktop: DesktopSnapshot = { revision: 0, drafts: [], appearance: structuredClone(DEFAULT_APPEARANCE) };
try {
  const saved: unknown = JSON.parse(globalThis.localStorage.getItem(themeKey) ?? 'null');
  if (isAppearance(saved)) desktop.appearance = saved;
} catch { /* In private/file mode, changes can still be previewed in memory. */ }
document.querySelector('#preview-reset')!.addEventListener('click', () => {
  try { globalThis.localStorage.removeItem(themeKey); } catch { /* Optional. */ }
  if (location.hash) location.hash = ''; else location.reload();
});
// The preview build redirects the launcher's selected account/instance keys
// here. Never read or write real account preferences, even on a shared origin.
const selection = new Map<string, string>();
Object.defineProperty(window, 'knitPreviewSelection', { value: {
  getItem: (key: string) => selection.get(key) ?? null,
  setItem: (key: string, value: string) => { selection.set(key, value); },
  removeItem: (key: string) => { selection.delete(key); },
} });

const empty = scenario.value === 'empty';
let failLaunch = scenario.value === 'retry';
let registered = !empty;
const root = { rootId: uuid(), label: '示例游戏目录', available: true };
const accounts: AccountSummary[] = empty ? [] : [
  { accountId: uuid(), displayName: '小桦', gameName: 'Birch_01', ready: true, kind: 'offline' },
];
const games: InstanceSummary[] = empty ? [] : ['山谷生存', '红石工坊', '云端旅行'].map((displayName, i) => ({
  displayName, instanceId: uuid(), mcVersionId: ['1.20.1', '1.21.1', '1.18.2'][i]!, revision: 1, state: 'ready', isolation: 'on',
}));
const loaders = new Map<string, InstanceLoaderIdentity>();
if (games[0]) loaders.set(games[0].instanceId, { kind: 'fabric', version: '0.16.14' });
let settings: SettingsSummary = { memoryMiB: 2048, isolationDefault: true, theme: 'system', revision: 0 };
let download = { ...DEFAULT_DOWNLOAD_PREFERENCES, revision: 0 };
const sessions: SessionSnapshot[] = [];
const tasks: TaskSnapshot[] = empty ? [] : (['completed', 'cancelled'] as const).map(state => ({
  taskId: uuid(), kind: 'download', state, stage: state, revision: 3, bytesDone: 0,
}));
const results = new Map<string, NonNullable<InstanceData['tasks:get']['result']>>();
const subscriptions = new Map<string, Set<(snapshot: TaskSnapshot) => void>>();
const notify = (snapshot: TaskSnapshot) => {
  tasks[tasks.findIndex(t => t.taskId === snapshot.taskId)] = snapshot;
  subscriptions.get(snapshot.taskId)?.forEach(receive => { receive(snapshot); });
};

function simulate(kind: TaskSnapshot['kind'], duration: number, complete: () => InstanceData['tasks:get']['result']) {
  const taskId = uuid();
  const started = performance.now();
  tasks.unshift({ taskId, kind, revision: 1, bytesDone: 0, bytesTotal: 100, stage: kind === 'install' ? 'downloading' : 'preparing', state: 'running' });
  const timer = setInterval(() => {
    const item = tasks.find(t => t.taskId === taskId);
    if (!item || item.state !== 'running') { clearInterval(timer); return; }
    const percent = Math.floor((performance.now() - started) * 100 / duration);
    if (percent < 100) { notify({ ...item, bytesDone: percent, revision: item.revision + 1 }); return; }
    clearInterval(timer);
    const result = complete();
    if (result) results.set(taskId, result);
    notify({ ...item, state: 'completed', stage: 'completed', bytesDone: 100, revision: item.revision + 1 });
  }, 250);
  return success({ taskId });
}
function install(displayName: string, mcVersionId: string, isolation: InstanceSummary['isolation'], loader?: InstanceLoaderIdentity) {
  return simulate('install', 4600, () => {
    const instanceId = uuid();
    games.unshift({ instanceId, displayName, mcVersionId, revision: 1, isolation, state: 'ready' });
    if (loader) loaders.set(instanceId, loader);
    return { instanceId };
  });
}
if (scenario.value === 'progress') {
  tasks.push({ taskId: uuid(), kind: 'download', state: 'needsRecovery', stage: 'needsRecovery', revision: 2, bytesDone: 0 });
  simulate('download', 90000, () => undefined);
}

const tabId = uuid();
let web: WebSnapshot = {
  revision: 1, activeId: tabId, bookmarks: [], popup: null, packImport: true,
  tabs: [{ id: tabId, title: '本地演示', url: '', status: 'blank', canBack: false, canForward: false, zoom: 1, icon: null, adapter: null }],
  downloads: [{
    id: uuid(), filename: 'Birch-Demo.mrpack', origin: 'https://example.invalid', fileKind: 'modpack', status: 'ready',
    receivedBytes: 2048, totalBytes: 2048, note: null, packTaskId: null,
    packPreview: { name: '白桦林演示包', minecraft: '1.20.1', loader: 'Fabric', required: 2, optional: 0, overrides: 1 },
  }],
};
const catalogTime = '2026-01-01T00:00:00.000Z';
const preview = {
  handshake: async () => success({ selectedVersion: 1, sessionId: uuid(), capabilities: [
    'workbench.v1', 'roots.v1', 'desktop.v1', 'instances.v1', 'instances.v2', 'catalog.v1', 'accounts.v1',
    'java.v1', 'settings.v1', 'downloads.v1', 'game.v1', 'sessions.v1', 'tasks.v1', 'task-targets.v1',
    'loaders.v1', 'skin.v1', 'web-extensions.v1', 'packs.import.v1', 'resources.v1', 'resources.search.v1',
  ] }),
  listRoots: async () => success({ items: registered ? [root] : [] }),
  chooseRoot: async () => { registered = true; return success({ selection: 'chosen', rootId: root.rootId, label: root.label }); },
  listAccounts: async () => success({ items: [...accounts] }),
  createOfflineAccount: async (_id, input) => {
    const account: AccountSummary = { ...input, kind: 'offline', accountId: uuid(), ready: true };
    accounts.push(account);
    return success({ account });
  },
  getDesktop: async () => success({ ...desktop }),
  updateAppearance: async (id, input) => {
    if (!isAppearance(input.appearance)) return desktopFailure<'desktop:appearance'>(id, 'INVALID_ARGUMENT', uuid());
    if (input.expectedRevision !== desktop.revision) return desktopFailure<'desktop:appearance'>(id, 'REVISION_CONFLICT', uuid());
    desktop.revision++;
    desktop.appearance = input.appearance;
    try { globalThis.localStorage.setItem(themeKey, JSON.stringify(desktop.appearance)); }
    catch { document.querySelector('#preview-note')!.textContent = '当前浏览器只在本页保留设置'; }
    return success({ ...desktop });
  },
  chooseDesktopIcon: async id => desktopFailure<'desktop:chooseIcon'>(id, 'UNAVAILABLE', uuid()),
  getSettings: async () => success(settings),
  updateSettings: async (_id, input) => {
    settings = { ...settings, ...input.patch, revision: settings.revision + 1 };
    return success(settings);
  },
  chooseJava: async () => {
    const javaId = uuid();
    settings = { ...settings, javaId, revision: settings.revision + 1 };
    return success({ selection: 'chosen', java: { javaId, major: 21, arch: 'x64', source: 'system', available: true } });
  },
  getDownloadSettings: async () => success(download),
  updateDownloadSettings: async (_id, input) => {
    download = { ...input.preferences, revision: download.revision + 1 };
    return success(download);
  },
  listInstances: async () => success({ items: [...games] }),
  listInstancesV2: async () => ({ contractVersion: 2, ok: true, requestId: uuid(), data: { items:
    games.map(({ mcVersionId, ...game }) => ({ ...game, minecraftVersion: mcVersionId, isolation: game.isolation === 'off' ? 'off' : 'on',
      loader: loaders.get(game.instanceId) ?? { kind: 'vanilla' } })),
  } }),
  listInstanceTaskTargets: async () => success({ items: [] }),
  catalog: async query => success({ cached: true, fetchedAt: catalogTime, page: {
    items: (query.channel === 'release' ? ['1.21.1', '1.20.1', '1.19.4', '1.18.2', '1.16.5'] : [])
      .map(mcVersionId => ({ mcVersionId, status: 'verified', type: 'release', releaseTime: catalogTime })),
  } }),
  installRequirements: async ({ mcVersionId }) => success({ javaMajor: mcVersionId === '1.21.1' ? 21 : 17, source: 'official' }),
  loaderVersions: async ({ loader }) => success({ items: [{
    loaderVersion: { fabric: '0.16.14', quilt: '0.28.0', forge: '47.2.0', neoforge: '21.1.90' }[loader],
    stable: true, support: 'verified',
  }] }),
  createInstance: async (_id, input) => install(input.displayName, input.mcVersionId, input.isolation),
  createLoaderInstance: async (_id, input) => install(input.displayName, input.minecraftVersion, input.isolation,
    { kind: input.loader, version: input.loaderVersion }),
  listTasks: async query => success({ items: tasks.filter(t => !query.state || t.state === query.state).slice(0, query.limit) }),
  getTask: async taskId => {
    const snapshot = tasks.find(t => t.taskId === taskId);
    const result = results.get(taskId);
    if (!snapshot) return instanceFailure<'tasks:get'>(uuid(), 'TASK_NOT_FOUND', uuid());
    return success(result ? { snapshot, result } : { snapshot });
  },
  subscribeTask: async (taskId, listener) => {
    const snapshot = tasks.find(t => t.taskId === taskId);
    const group = subscriptions.get(taskId) ?? new Set();
    group.add(listener); subscriptions.set(taskId, group);
    return {
      result: snapshot ? success({ subscriptionId: uuid(), snapshot, seq: snapshot.revision })
        : instanceFailure<'tasks:subscribe'>(uuid(), 'TASK_NOT_FOUND', uuid()),
      dispose() { group.delete(listener); if (!group.size) subscriptions.delete(taskId); },
    };
  },
  controlTask: async (taskId, action) => {
    const snapshot = tasks.find(t => t.taskId === taskId);
    if (action !== 'cancel' || snapshot?.state !== 'running') return instanceFailure<'tasks:control'>(uuid(), 'INVALID_TASK_STATE', uuid());
    notify({ ...snapshot, revision: snapshot.revision + 1, state: 'cancelled', stage: 'cancelled' });
    return success({ taskId, accepted: true, state: 'cancelled' });
  },
  listSessions: async () => success({ items: [...sessions] }),
  launchGame: async (id, { instanceId }) => {
    if (failLaunch) { failLaunch = false; return gameFailure<'game:launch'>(id, 'UNAVAILABLE', uuid()); }
    return simulate('launch', 1600, () => {
      const sessionId = uuid();
      sessions.unshift({ sessionId, instanceId, startedAt: new Date().toISOString(), revision: 1, state: 'running' });
      return { sessionId };
    });
  },
  stopGame: async (id, { sessionId, confirmed }) => {
    const index = sessions.findIndex(item => item.sessionId === sessionId);
    if (!confirmed || index < 0) return gameFailure<'game:stop'>(id, 'CONFIRMATION_REQUIRED', uuid());
    return simulate('stop', 600, () => {
      const session = sessions.find(item => item.sessionId === sessionId)!;
      sessions[sessions.indexOf(session)] = { ...session, revision: session.revision + 1, state: 'exited', exitCode: 0 };
      return { sessionId, stopped: true, exitCode: 0 };
    });
  },
  getSession: async id => {
    const session = sessions.find(item => item.sessionId === id);
    return session ? success(session) : gameFailure<'sessions:get'>(uuid(), 'SESSION_NOT_FOUND', uuid());
  },
  webExtensions: async action => {
    if (action.kind === 'installPack') {
      if (!registered) return webFailure(uuid(), 'UNAVAILABLE');
      const installed = install(action.name, '1.20.1', 'on', { kind: 'fabric', version: '0.16.14' });
      web = { ...web, revision: web.revision + 1, downloads: web.downloads.map(item => item.id !== action.downloadId ? item :
        { ...item, note: 'packQueued', packTaskId: installed.data.taskId }) };
    } else if (action.kind === 'removeDownload') {
      web = { ...web, revision: web.revision + 1, downloads: web.downloads.filter(item => item.id !== action.downloadId) };
    } else if (!['state', 'layout', 'deactivate'].includes(action.kind)) return webFailure(uuid(), 'UNAVAILABLE');
    return success(web);
  },
  skinList: async () => success({ providers: [], accounts: [] }),
  skinDiscover: async () => skinFailure<'skin:discover'>(uuid(), 'UNAVAILABLE', uuid()),
  resourceLibrary: async () => success({ items: [] }),
  searchResources: async query => success({ offset: query.offset, total: 0, items: [] }),
  openResourceLibrary: async () => resourceFailure<'resources:open'>(uuid(), 'UNAVAILABLE', uuid()),
} satisfies Partial<LauncherBridge>;
Object.defineProperty(window, 'oucl', { value: preview });
