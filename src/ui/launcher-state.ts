import { create } from 'zustand';
import { UUID_PATTERN } from '../shared/contracts/handshake.js';
import type { AccountSummary, SettingsSummary } from '../shared/contracts/profiles.js';
import type { OnlineAccountSummary } from '../shared/contracts/online-accounts.js';

import type { RootSummary } from '../shared/contracts/roots.js';

export type LauncherAccount = AccountSummary | OnlineAccountSummary;
import type { InstanceSummary, TaskSnapshot } from '../shared/contracts/instances.js';
import type { InstanceLoaderIdentity } from '../shared/contracts/instances-v2.js';
import type { MessageKey } from '../shared/locales/messages.js';
import type { TaskQueryView } from './task-query.js';
import { rendererTaskReads, TaskQuerySession } from './task-query.js';

export type Page = string;
interface LauncherState {
  page: Page; setPage(page: Page): void; rootId: string | undefined; setRoot(rootId: string | undefined): void;
  roots: RootSummary[]; rootError: MessageKey | undefined; refreshRoots(): Promise<void>;
  onlineAccountsAvailable: boolean;
  identityProviders: { microsoft: boolean; yggdrasil: boolean } | undefined;
  profileError: MessageKey | undefined; accounts: LauncherAccount[]; accountId: string | undefined;
  preferredAccountId: string | undefined; selectAccount(id: string | undefined): void;
  instances: InstanceSummary[]; instanceId: string | undefined; selectInstance(id: string): void;
  instanceLoaders: Record<string, InstanceLoaderIdentity>;
  tasks: TaskSnapshot[]; settings: SettingsSummary | undefined; error: MessageKey | undefined;
  tasksComplete: boolean; instancesComplete: boolean; historyComplete: boolean; historyRestarted: boolean; historyBrowsing: boolean; gameListBusy: boolean;
  gameListError: MessageKey | undefined; taskQueryErrors: Record<string, MessageKey>;
  loadMoreGame(history?: boolean): Promise<void>; queryTask(taskId: string): Promise<void>;
  refreshProfiles(): Promise<void>; refreshGame(): Promise<void>; refreshSettings(): Promise<void>;
}
let generation = 0;
let profileGeneration = 0;
let rootGeneration = 0;
const preferredInstances = new Map<string, string>();
const pendingTaskReads = new Set<string>();
let current: { rootId: string; session: TaskQuerySession; busy: boolean; refreshQueued?: boolean; generation: number } | undefined;

const ACCOUNT_SELECTION = 'knitcraft.launch.v1.account';
const instanceSelection = (rootId: string): string => `knitcraft.launch.v1.instance:${rootId}`;

// These profile-local preferences contain only IDs. Readiness always comes from the live lists.
function readSelection(key: string): string | undefined {
  try {
    const id = window.localStorage.getItem(key);
    return id && UUID_PATTERN.test(id) ? id : undefined;
  } catch { return undefined; }
}
function saveSelection(key: string, id: string | undefined): void {
  try {
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch { /* The current session can still use the selection when storage is unavailable. */ }
}

/** Shared renderer projections survive navigation. The preload bridge supplies the live records. */
export const useLauncher = create<LauncherState>((set, get) => ({
  page: 'home', setPage: page => { set({ page }); }, rootId: undefined,
  setRoot: rootId => { if (rootId !== get().rootId) {
    const instanceId = rootId ? preferredInstances.get(rootId) ?? readSelection(instanceSelection(rootId)) : undefined;
    if (rootId && instanceId) preferredInstances.set(rootId, instanceId);
    generation++; current = undefined;
    set({ rootId, instances: [], instanceLoaders: {}, instanceId, tasks: [], tasksComplete: false, instancesComplete: false,
      historyComplete: false, historyRestarted: false, historyBrowsing: false, gameListBusy: false, gameListError: undefined, taskQueryErrors: {} });
  } },
  roots: [], rootError: undefined,
  refreshRoots: async () => {
    const revision = ++rootGeneration;
    try {
      const result = await window.oucl?.listRoots();
      if (revision !== rootGeneration) return;
      if (!result?.ok) { set({ rootError: result?.error.messageKey ?? 'rootsUnavailable' }); return; }
      set({ roots: result.data.items, rootError: undefined });
      const available = result.data.items.filter(item => item.available);
      get().setRoot(available.find(item => item.rootId === get().rootId)?.rootId ?? available[0]?.rootId);
    } catch { if (revision === rootGeneration) set({ rootError: 'rootsUnavailable' }); }
  },
  onlineAccountsAvailable: false, identityProviders: undefined, profileError: undefined, accounts: [], accountId: undefined, preferredAccountId: undefined,
  selectAccount: accountId => {
    saveSelection(ACCOUNT_SELECTION, accountId);
    set({ accountId, preferredAccountId: accountId });
  },
  instances: [], instanceLoaders: {}, instanceId: undefined,
  selectInstance: instanceId => {
    const { rootId } = get();
    if (rootId) {
      preferredInstances.set(rootId, instanceId);
      saveSelection(instanceSelection(rootId), instanceId);
    }
    set({ instanceId });
  },
  tasks: [], settings: undefined, error: undefined,
  tasksComplete: false, instancesComplete: false, historyComplete: false, historyRestarted: false, historyBrowsing: false, gameListBusy: false, gameListError: undefined, taskQueryErrors: {},
  refreshProfiles: async () => {
    const bridge = window.oucl;
    if (!bridge) return;
    const revision = ++profileGeneration;
    const { identityProviders, onlineAccountsAvailable: onlineAvailable } = get();
    const [result, online] = await Promise.all([bridge.listAccounts().catch(() => undefined), onlineAvailable ? bridge.onlineAccounts?.({ kind: 'list' }).catch(() => undefined) : undefined]);
    if (revision !== profileGeneration) return;
    const prior = get();
    const onlineItems = online?.ok && online.data.kind === 'accounts' ? online.data.items : undefined;
    const accounts: LauncherAccount[] = [
      ...(result?.ok ? result.data.items : prior.accounts.filter(item => item.kind === 'offline').map(item => ({ ...item, ready: false as const }))),
      ...(onlineItems ?? prior.accounts.filter(item => item.kind !== 'offline').map(item => ({ ...item, ready: false }))),
    ];
    const previous = prior.accounts.find(item => item.accountId === prior.accountId);
    if (previous && previous.kind !== 'offline' && identityProviders?.[previous.kind] === false
      && !accounts.some(item => item.accountId === previous.accountId)) accounts.push({ ...previous, ready: false });
    const preferredAccountId = prior.preferredAccountId ?? readSelection(ACCOUNT_SELECTION);
    const selected = accounts.find(item => item.accountId === prior.accountId);
    const accountId = preferredAccountId ?? selected?.accountId ?? accounts.find(item => item.ready)?.accountId;
    const missingOnline = onlineAvailable && !!bridge.onlineAccounts && !onlineItems && (!identityProviders || identityProviders.microsoft || identityProviders.yggdrasil);
    set({ accounts, accountId, preferredAccountId,
      profileError: !result?.ok ? result?.error.messageKey ?? 'unavailable' : missingOnline ? 'onlineAccountUnavailable' : undefined });
  },
  refreshSettings: async () => { if (!window.oucl) return; const result = await window.oucl.getSettings(); if (result.ok) { if (result.data.revision >= (get().settings?.revision ?? 0)) set({ settings: result.data }); } else set({ error: result.error.messageKey }); },
  refreshGame: async () => {
    const rootId = get().rootId, bridge = window.oucl; if (!bridge || !rootId) return;
    if (current?.busy) {
      // A completion may arrive after publishing the first page but before history finishes.
      if (!get().historyBrowsing) current.refreshQueued = true;
      return;
    }
    set({ historyBrowsing: false });
    const ticket = ++generation; const valid = (): boolean => generation === ticket && get().rootId === rootId;
    async function read<T>(operation: () => Promise<T>): Promise<T> {
      const result = await rendererTaskReads.run(operation, () => valid() && !document.hidden); if (result === undefined) throw new Error('READ_ABANDONED'); return result;
    }
    current = { rootId, generation: ticket, busy: false, session: new TaskQuerySession({
      listTasks: query => read(() => bridge.listTasks(query)), listInstances: query => read(() => bridge.listInstances(query)),
      getTask: taskId => read(() => bridge.getTask(taskId)),
    }, rootId, get().tasks) };
    const firstPages = get().loadMoreGame();
    // Loader identity is supplementary; it does not establish instance-list completeness.
    void read(() => bridge.listInstancesV2(rootId)).then(result => {
      if (valid() && result.ok) set({ instanceLoaders: Object.fromEntries(result.data.items.map(item => [item.instanceId, item.loader])) });
    }).catch(() => {});
    await firstPages;
  },
  loadMoreGame: async (history = false) => {
    const selected = current; if (!selected || selected.busy) return;
    const valid = (): boolean => current === selected && generation === selected.generation && get().rootId === selected.rootId;
    selected.busy = true; set({ gameListBusy: true, historyBrowsing: history || get().historyBrowsing });
    const publish = (view: TaskQueryView): void => {
      if (!valid()) return;
      const instanceMap = new Map((view.instancesComplete ? [] : get().instances).map(item => [item.instanceId, item]));
      for (const item of view.instances) if (item.revision >= (instanceMap.get(item.instanceId)?.revision ?? 0)) instanceMap.set(item.instanceId, item);
      const instances = [...instanceMap.values()];
      const tasks = new Map(get().tasks.map(item => [item.taskId.toLowerCase(), item]));
      for (const item of view.tasks) if (item.revision >= (tasks.get(item.taskId.toLowerCase())?.revision ?? 0)) tasks.set(item.taskId.toLowerCase(), item);
      const previous = get().instanceId;
      const previousState = instanceMap.get(previous ?? '')?.state;
      const ready = instances.find(item => item.state === 'ready')?.instanceId;
      // Only automatic choices can move away from a failed first attempt. Names are not identities.
      const retryReady = previousState === 'cancelled' || previousState === 'failed' ? ready : undefined;
      const instanceId = preferredInstances.get(selected.rootId) ?? retryReady
        ?? (!view.instancesComplete || previousState ? previous : undefined) ?? ready ?? instances[0]?.instanceId;
      set({ ...view, tasks: [...tasks.values()], instances, instanceId,
        error: get().error, gameListError: view.error ? 'unavailable' : undefined });
    };
    try {
      publish(await selected.session.load(() => valid() && !document.hidden, history, publish));
    } catch { if (valid()) set({ gameListError: 'unavailable' }); }
    finally {
      selected.busy = false;
      if (valid()) {
        if (selected.refreshQueued && !document.hidden) await get().refreshGame();
        else set({ gameListBusy: false });
      }
    }
  },
  queryTask: async taskId => {
    const bridge = window.oucl, ticket = generation, rootId = get().rootId; if (!bridge || !rootId) return;
    const valid = (): boolean => generation === ticket && get().rootId === rootId;
    const pendingKey = `${ticket}:${taskId.toLowerCase()}`; if (pendingTaskReads.has(pendingKey)) return;
    pendingTaskReads.add(pendingKey);
    try {
      const result = await rendererTaskReads.run(() => bridge.getTask(taskId), valid); if (!valid() || !result) return;
      if (result.ok && result.data.snapshot.taskId.toLowerCase() === taskId.toLowerCase()) {
        const errors = { ...get().taskQueryErrors }; delete errors[taskId];
        const old = get().tasks.find(task => task.taskId.toLowerCase() === taskId.toLowerCase());
        set({ tasks: old && old.revision > result.data.snapshot.revision ? get().tasks
          : [...get().tasks.filter(task => task.taskId.toLowerCase() !== taskId.toLowerCase()), result.data.snapshot], taskQueryErrors: errors });
      } else set({ taskQueryErrors: { ...get().taskQueryErrors, [taskId]: result.ok ? 'unavailable' : result.error.messageKey } });
    } catch { if (valid()) set({ taskQueryErrors: { ...get().taskQueryErrors, [taskId]: 'unavailable' } }); }
    finally { pendingTaskReads.delete(pendingKey); }
  },
}));

/** Opens the Minecraft catalog from an install shortcut. */
export function openMinecraftDownloads(): void {
  window.dispatchEvent(new Event('oucl:vanilla-downloads'));
  useLauncher.getState().setPage('downloads');
}
