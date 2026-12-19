import { createRoot } from 'react-dom/client';
import { INTEGRITY_CAPABILITY } from '../../src/shared/contracts/instance-integrity.js';
import type { IntegrityResult } from '../../src/shared/contracts/instance-integrity.js';
import type { LauncherBridge } from '../../src/shared/contracts/handshake.js';
import type { InstanceSummary, TaskSnapshot } from '../../src/shared/contracts/instances.js';
import type { OnlineAccountsResult } from '../../src/shared/contracts/online-accounts.js';
import type { SkinBridge, SkinProvider } from '../../src/shared/contracts/skin.js';
import type { MultiplayerRelay } from '../../src/shared/contracts/multiplayer.js';
import type { DownloadPreferences } from '../../src/shared/contracts/download-preferences.js';
import { DEFAULT_DOWNLOAD_PREFERENCES } from '../../src/shared/contracts/download-preferences.js';
import type { ResourcePayloads, ResourceQuery } from '../../src/shared/contracts/resources.js';
import { profileFailure } from '../../src/shared/contracts/profiles.js';
import { MESSAGES as m } from '../../src/shared/locales/messages.js';
import { SKIN_TEXT as skin } from '../../src/shared/locales/skin.js';
import { MULTIPLAYER_MESSAGES as room } from '../../src/shared/locales/multiplayer-messages.js';
import { App } from '../../src/ui/App.js';
import { useLauncher } from '../../src/ui/launcher-state.js';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
async function until(test: () => unknown, message: string) {
  const end = Date.now() + 10000;
  while (!test()) { check(Date.now() < end, message); await delay(25); }
}
function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector); check(found, selector); return found;
}
async function button(selector: string, text: string) {
  const find = () => [...document.querySelectorAll<HTMLButtonElement>(selector)].find(b => !b.disabled && b.textContent === text);
  await until(find, 'Missing button ' + text); find()!.click(); await delay(15);
}
function edit(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const isText = input instanceof HTMLInputElement;
  Object.getOwnPropertyDescriptor(isText ? HTMLInputElement.prototype : HTMLSelectElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(isText ? 'input' : 'change', { bubbles: true }));
}
const success = <T,>(data: T) => ({ contractVersion: 1, ok: true, requestId: crypto.randomUUID(), data } as const);
const top = (page: string) => element<HTMLButtonElement>(`.top-nav [data-page="${page}"]`).click();
const tools = (text: string) => button('.feature-center-tabs button', text);
const tab = (text: string) => button('.download-tabs button', text);

function skinSites() {
  const site = (name: string): SkinProvider => ({
    providerId: crypto.randomUUID(), name, apiRoot: `https://${name}.example.org/api/`, homepage: `https://${name}.example.org/`,
    adapter: 'yggdrasil', loginByName: false,
  });
  const first = site('first'), second = site('second');
  let providers = [first];
  return {
    async skinList() { return success({ providers, accounts: [] }); },
    async skinDiscover() { return success({ discoveryId: crypto.randomUUID(), provider: second }); },
    async skinAddProvider() { providers = [first, second]; return success(second); },
    async skinRemoveProvider(id) { providers = providers.filter(item => item.providerId !== id); return success({}); },
    async skinLogin() {
      return success({ state: 'select' as const, loginId: crypto.randomUUID(),
        roles: ['FirstRole', 'SecondRole'].map(gameName => ({ gameName, uuid: crypto.randomUUID() })) });
    },
    async skinCancelLogin() { return success({}); },
  } satisfies Partial<SkinBridge>;
}

async function verifySkinSites() {
  const panel = `section[aria-label="${skin.title}"]`;
  const select = () => element<HTMLSelectElement>(panel + ' .registered-root select');
  const click = (text: string) => button(panel + ' button', text);
  const username = () => element<HTMLInputElement>(panel + ' input[autocomplete="username"]');
  const password = () => element<HTMLInputElement>(panel + ' input[type=password]');
  const fill = () => { edit(username(), 'local@example.org'); edit(password(), crypto.randomUUID()); };
  await until(() => document.querySelector(panel + ' .registered-root select'), 'No skin site');
  edit(element<HTMLInputElement>(panel + ' input[placeholder]'), 'https://second.example.org/');
  await click(skin.discover);
  fill();
  await click(skin.remove);
  await click(skin.addProvider);
  await until(() => select().selectedOptions[0]?.textContent === 'second', 'New site was not selected');
  check(!username().value && !password().value && !element(panel).textContent?.includes(skin.confirm),
    'New skin site inherited credentials or a removal confirmation');
  fill();
  await click(skin.remove);
  await click(skin.confirm);
  await until(() => select().selectedOptions[0]?.textContent === 'first', 'Missing previous site');
  check(!username().value && !password().value, 'Previous site inherited the removed site credentials');
  edit(element<HTMLInputElement>(panel + ' input[placeholder]'), 'https://second.example.org/');
  await click(skin.discover);
  fill();
  await click(skin.remove);
  await click(skin.signin);
  await until(() => element(panel).textContent?.includes(skin.activateRole), 'Missing role selection');
  const blocked = (text: string) => ![...document.querySelectorAll<HTMLButtonElement>(panel + ' button')]
    .some(item => !item.disabled && item.textContent === text);
  check(select().disabled && blocked(skin.addProvider) && blocked(skin.confirm), 'Site switch allowed during role selection');
  await click(skin.cancel);
  await click(skin.addProvider);
  await until(() => select().selectedOptions[0]?.textContent === 'second', 'Switch still blocked after cancellation');
}

async function verifyInstallNavigation() {
  top('downloads');
  await until(() => document.querySelector('.version-select'), 'Minecraft version list');
  element<HTMLButtonElement>('.version-select').click();
  const name = () => element<HTMLInputElement>('.install-confirm input');
  const isolation = () => element<HTMLSelectElement>(`.install-confirm select[aria-label="${m.isolationOn}"]`);
  await until(() => document.querySelector<HTMLInputElement>('.install-confirm input')?.value === '1.20.1'
    && document.querySelector<HTMLButtonElement>('.install-confirm .primary')?.disabled === false, 'Install form');
  const draft = 'Navigation draft';
  edit(name(), draft);
  edit(isolation(), 'off');

  for (const label of [m.uiMods, m.uiResourcepacks, m.uiShaders, m.uiLibrary]) {
    for (const selector of ['.selected-instance .empty-state button', '.add-game']) {
      await tab(label);
      check(element('.download-tabs [aria-pressed="true"]').textContent === label, `Could not select ${label}`);
      top('home');
      await until(() => document.querySelector('.top-nav [data-page="home"][aria-current="page"]'), 'Home navigation');
      element<HTMLButtonElement>(selector).click();
      const path = `${label} via ${selector}`;
      await until(() => document.querySelector('.top-nav [data-page="downloads"][aria-current="page"]')
        && element('.download-tabs [aria-pressed="true"]').textContent === 'Minecraft'
        && !element('.version-select').closest('[hidden]'), `Minecraft version list from ${path}`);
      check(element('.selected-version').textContent === '1.20.1' && name().value === draft && isolation().value === 'off',
        `Install form changed from ${path}`);
    }
  }
  top('home');
}

export async function verifyMaintenance() {
  const rootId = crypto.randomUUID(), offline = crypto.randomUUID(), online = crypto.randomUUID();
  const instances: InstanceSummary[] = ['First', 'Second'].map(displayName => ({ displayName, instanceId: crypto.randomUUID(), mcVersionId: '1.20.1', isolation: 'on', revision: 7, state: 'ready' }));
  let visibleInstances: InstanceSummary[] = [];
  let integrityEnabled = false, integrityReads = 0;
  let releaseIntegrity: (() => void) | undefined;
  let registered = false;
  let available = false, rootReads = 0, onlineTimeout = false, signedOut = false, starts = 0;
  let finishLogin: ((r: OnlineAccountsResult) => void) | undefined;
  let relay: MultiplayerRelay | null = null;
  let revision = 1, memory = 2048, downloads: DownloadPreferences = { ...DEFAULT_DOWNLOAD_PREFERENCES };
  const settings = () => ({ revision, rootId, memoryMiB: memory, isolationDefault: true, theme: 'system' as const });
  const accountView = () => success({ kind: 'accounts' as const, microsoftConfigured: true, items: signedOut ? [] :
    [{ kind: 'microsoft' as const, accountId: online, displayName: 'Online', gameName: 'Online', ready: true, entitlement: 'owned' as const }] });
  const queries: ResourceQuery[] = []; let emptyShaders = false;
  const rows = (['shader', 'resourcepack', 'mod', 'mod'] as const).map((kind, i) => ({ kind, taskId: crypto.randomUUID(), fileId: 'a'.repeat(40),
    projectId: 'ResProj' + i, versionId: 'Version' + i, title: 'Library ' + i, versionName: '1', filename: i < 2 ? kind + '.zip' : 'test.jar',
    downloaded: i < 2, size: 3, ...(i >= 2 ? { retryable: i === 2 } : {}) }));
  const tasks: TaskSnapshot[] = rows.slice(2).map(row => ({ taskId: row.taskId, kind: 'download', state: 'needsRecovery', stage: 'needsRecovery', bytesDone: 0, revision: 2 }));
  const added: ResourcePayloads['resources:addToInstance'][] = [], retries: ResourcePayloads['resources:download'][] = [];
  const bridge = {
    ...skinSites(),
    handshake: async () => success({ selectedVersion: 1, sessionId: crypto.randomUUID(), capabilities: ['roots.v1', 'instances.v1', 'catalog.v1', 'accounts.v1', 'accounts.online.v1', 'skin.v1', 'multiplayer.v1', 'settings.v1', 'downloads.v1', 'resources.v1', 'resources.search.v1', ...(integrityEnabled ? [INTEGRITY_CAPABILITY] : [])] }),
    listRoots: async () => { rootReads++; return success({ items: registered ? [{ rootId, label: 'Removable', available }] : [] }); },
    catalog: async () => {
      const releaseTime = '2023-06-12T00:00:00.000Z';
      return success({ page: { items: [{ mcVersionId: '1.20.1', type: 'release', releaseTime, status: 'verified' }] }, fetchedAt: releaseTime, cached: true });
    },
    installRequirements: async () => success({ javaMajor: 17, source: 'official' }),
    listAccounts: async () => success({ items: [{ accountId: offline, kind: 'offline', displayName: 'Offline', gameName: 'Offline', ready: true }] }),
    onlineAccounts: async action => {
      if (action.kind === 'beginMicrosoft') { starts++; return new Promise<OnlineAccountsResult>(resolve => { finishLogin = resolve; }); }
      if (action.kind === 'cancelMicrosoft') { finishLogin?.({ contractVersion: 1, ok: false, requestId: crypto.randomUUID(), error: 'CANCELLED' }); finishLogin = undefined; }
      if (onlineTimeout) return { contractVersion: 1, ok: false, requestId: crypto.randomUUID(), error: 'TIMEOUT' };
      return accountView();
    },
    multiplayer: async input => { if (input.action === 'configure') relay = input.relay;
      return success({ supported: true, engineInstalled: true, games: [], room: null, relay }); },
    getSettings: async () => success(settings()),
    updateSettings: async (id, payload) => {
      if (payload.expectedRevision !== revision) return profileFailure<'settings:update'>(id, 'REVISION_CONFLICT', id);
      memory = payload.patch.memoryMiB ?? memory; revision++; return success(settings());
    },
    getDownloadSettings: async () => success({ revision, ...downloads }),
    updateDownloadSettings: async (id, payload) => {
      if (payload.expectedRevision !== revision) return profileFailure<'settings:downloadsUpdate'>(id, 'REVISION_CONFLICT', id);
      downloads = payload.preferences; revision++; return success({ revision, ...downloads });
    },
    listInstances: async () => success({ items: visibleInstances }),
    listInstancesV2: async () => ({ contractVersion: 2, requestId: crypto.randomUUID(), ok: true, data: {
      items: visibleInstances.map((item, i) => ({ instanceId: item.instanceId, displayName: item.displayName, minecraftVersion: item.mcVersionId,
        isolation: 'on' as const, revision: item.revision, state: item.state, loader: i === 0
          ? { kind: 'vanilla' as const } : { kind: 'quilt' as const, version: '0.29.2' } })),
    } }),
    checkInstanceIntegrity: async query => {
      const first = instances[0]!;
      check(query.rootId === rootId && query.instanceId === first.instanceId && query.expectedRevision === first.revision, 'Wrong inspection identity');
      const base = { rootId, instanceId: first.instanceId, revision: first.revision, checked: 12, missing: 0, corrupt: 0, unknown: 0, findings: [] };
      integrityReads++;
      if (integrityReads === 1) return new Promise<IntegrityResult>(resolve => { releaseIntegrity = () => { resolve(success(base)); }; });
      if (integrityReads === 2) throw new Error('Unavailable bridge');
      if (integrityReads === 3) return success({ ...base, unknown: 1, findings: [
        { ordinal: 7, area: 'object' as const, status: 'unknown' as const, artifactId: 'sha1-' + 'a'.repeat(40) },
      ] });
      return success(base);
    },
    listTasks: async query => success({ items: tasks.filter(t => !query.state || query.state === t.state) }),
    getTask: async id => success({ snapshot: tasks.find(t => t.taskId === id)! }),
    resourceLibrary: async () => success({ items: rows }),
    searchResources: async query => {
      queries.push(query);
      const total = query.kind === 'mod' ? 21 : query.kind === 'shader' && emptyShaders ? 0 : 1;
      return success({ offset: query.offset, total, items: Array.from({ length: Math.min(20, Math.max(0, total - query.offset)) }, (_, i) =>
        ({ kind: query.kind, projectId: 'Project' + i, title: query.kind + (i + query.offset), author: 'Fixture', downloads: 0, description: '' })) });
    },
    addResourceToInstance: async input => { added.push(input); return success({ instanceId: input.instanceId }); },
    downloadResource: async (requestId, input) => {
      retries.push(input);
      if (retries.length === 1) return { contractVersion: 1, requestId, ok: false,
        error: { category: 'biz', code: 'UNAVAILABLE', messageKey: 'resourceLibraryFull', retryable: false, traceId: crypto.randomUUID() } };
      return success({ taskId: crypto.randomUUID() });
    },
  } satisfies Partial<LauncherBridge>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  const react = createRoot(element('#root')); react.render(<App />);
  await until(() => rootReads && document.querySelector('.first-run-guide'), 'Initial root read');
  async function recheck() {
    if (!document.querySelector('.first-run-guide')) await button('.first-run-reopen', m.firstRunReopen);
    const before = rootReads; await button('.first-run-guide button', m.firstRunRetry);
    await until(() => rootReads > before, 'Home did not read roots');
  }
  await recheck(); check(!useLauncher.getState().rootId, 'No registered game directory');
  await button('.selected-instance button', m.chooseStorage);
  await until(() => document.querySelector('.top-nav [data-page="settings"][aria-current="page"]'), 'Settings without a game directory');
  top('home');
  registered = true; available = true; await recheck();
  await until(() => useLauncher.getState().instancesComplete
    && document.querySelector('.selected-instance .empty-state button')?.textContent === m.uiInstallMinecraft, 'Empty registered game directory');
  await verifyInstallNavigation();
  await until(() => !useLauncher.getState().gameListBusy, 'Previous list query did not settle');
  visibleInstances = instances;
  await useLauncher.getState().refreshGame();
  await until(() => document.querySelectorAll('.instance-item').length === 2, 'Reconnected instances');
  await until(() => useLauncher.getState().instanceLoaders[instances[0]!.instanceId]?.kind === 'vanilla', 'Vanilla identity');
  const integrity = '.instance-integrity';
  check(!document.querySelector(integrity), 'Inspection shown without a capability');
  integrityEnabled = true; window.dispatchEvent(new Event('focus'));
  await until(() => document.querySelector(integrity), 'Missing integrity check');
  check(integrityReads === 0, 'Reading the home page must not start inspection');
  await button(integrity + ' button', m.integrityCheck);
  await until(() => releaseIntegrity && document.querySelector(integrity + ' button:disabled'), 'Inspection not pending');
  integrityEnabled = false; window.dispatchEvent(new Event('focus'));
  await until(() => !document.querySelector(integrity), 'Inspection retained after capability revocation');
  releaseIntegrity!();
  integrityEnabled = true; window.dispatchEvent(new Event('focus'));
  await until(() => document.querySelector(integrity), 'Missing restored integrity check');
  check(!document.querySelector('[data-integrity-result]'), 'Late inspection leaked after reactivation');
  await button(integrity + ' button', m.integrityCheck);
  await until(() => document.querySelector(integrity + ' [role=alert]')?.textContent === m.integrityUnavailable, 'Missing error for failed inspection');
  await button(integrity + ' button', m.integrityCheck);
  await until(() => document.querySelector('[data-integrity-result=issues]') && document.querySelector(integrity + ' code')?.textContent === 'sha1-' + 'a'.repeat(40),
    'Unknown evidence did not identify the artifact');
  await button(integrity + ' button', m.integrityCheck);
  await until(() => document.querySelector('[data-integrity-result=complete]'), 'Successful inspection did not replace old results');
  element<HTMLButtonElement>(`[data-instance-id="${instances[1]!.instanceId}"]`).click();
  await until(() => !document.querySelector(integrity), 'Vanilla report offered on a Quilt instance');
  edit(element<HTMLSelectElement>('.account-chooser select'), online); await delay(20);
  available = false; await recheck(); available = true; await recheck();
  await until(() => element('.selected-instance').textContent?.includes('Second'), 'Explicit instance lost on reconnection');
  onlineTimeout = true; await recheck();
  await until(() => element('.account-chooser').textContent?.includes(m.onlineAccountReadIncomplete), 'Missing account status');
  check(element<HTMLSelectElement>('.account-chooser select').value === online && element<HTMLButtonElement>('.launch-controls .primary').disabled, 'Identity changed on timeout');
  onlineTimeout = false; await recheck(); await until(() => !element<HTMLButtonElement>('.launch-controls .primary').disabled, 'Identity did not recover');
  check(useLauncher.getState().accountId === online, 'Online role lost');
  signedOut = true;
  await recheck();
  await until(() => element('.account-chooser').textContent?.includes(m.selectedAccountUnavailable), 'Missing sign-out notice');
  const accountSelect = element<HTMLSelectElement>('.account-chooser select');
  check(accountSelect.value === '' && element<HTMLButtonElement>('.launch-controls .primary').disabled, 'Sign-out silently selected another account');
  edit(accountSelect, offline);
  await until(() => useLauncher.getState().accountId === offline && !element<HTMLButtonElement>('.launch-controls .primary').disabled,
    'Explicit account reselection did not restore launch');

  top('tools'); await tools(m.uiAccountCenter); await button('.online-accounts button', m.microsoftSignIn);
  await tools(m.uiSkinCenter); await verifySkinSites(); await tools(m.uiAccountCenter);
  await button('.online-accounts button', m.microsoftCancel); await button('.online-accounts button', m.microsoftSignIn);
  check(starts === 2, 'Could not start a new login'); await button('.online-accounts button', m.microsoftCancel);
  await tools(m.uiMultiplayerCenter); const address = 'tcp://relay.example.net:11010';
  const input = element<HTMLInputElement>('input[placeholder^="tcp://"]'); const fields = input.closest('details')!;
  fields.open = true;
  for (let i = 1; i <= address.length; i++) { edit(input, address.slice(0, i)); await delay(0); }
  edit(fields.querySelectorAll('input')[1]!, 'A'.repeat(43) + '='); await delay(0);
  edit(fields.querySelectorAll('input')[2]!, 'stun.example.net:3478'); await button('details button', room.relaySave);
  check((relay as MultiplayerRelay | null)?.address === address, 'Relay inputs lost');

  top('settings');
  const mib = element<HTMLInputElement>('.memory-exact input'); const source = element<HTMLSelectElement>('.download-settings select');
  const save = (selector: string) => button(selector + ' .save-row button', m.uiSave);
  edit(mib, '4096'); edit(source, 'bmclapi'); await save('.download-settings'); await until(() => downloads.source === 'bmclapi', 'Mirror save');
  check(mib.value === '4096', 'Memory draft overwritten');
  edit(source, 'official'); await save('.settings-launch:not(.download-settings)'); await until(() => memory === 4096, 'Memory save');
  check(source.value === 'official', 'Download draft overwritten'); await save('.download-settings');
  await until(() => downloads.source === 'official', 'Second source save');
  edit(mib, '5120'); await delay(20); memory = 3072; revision++; await useLauncher.getState().refreshSettings();
  await button('.settings-launch:not(.download-settings) [role=alert] button', m.settingsKeep);
  await save('.settings-launch:not(.download-settings)'); await until(() => memory === 5120, 'Conflict choice was lost');

  top('downloads');
  for (const [label, kind] of [[m.uiResourcepacks, 'resourcepack'], [m.uiShaders, 'shader'], [m.uiShaders, 'shader']] as const) {
    await tab(m.uiMods); await until(() => queries.at(-1)?.kind === 'mod', 'Mod search');
    if (queries.at(-1)?.offset === 0) await button('.pagination button', m.uiNext);
    await until(() => queries.at(-1)?.offset === 20, 'Second page');
    await tab(label);
    await until(() => queries.at(-1)?.kind === kind && queries.at(-1)?.offset === 0, 'Wrong category offset');
    await until(() => emptyShaders && kind === 'shader' ? document.querySelector('.resource-list .empty-state') || document.body.textContent?.includes(m.uiNoResults)
      : [...document.querySelectorAll('.resource-row strong')].some(el => el.textContent === kind + '0'), 'Incorrect category results');
    if (kind === 'shader') emptyShaders = true;
  }
  await tab(m.uiLibrary);
  const articles = [...document.querySelectorAll<HTMLElement>('.library-item')];
  for (const [i, row] of rows.entries()) {
    const article = articles.find(a => a.querySelector('strong')?.textContent === row.title)!;
    const click = async (text: string) => { const b = [...article.querySelectorAll('button')].find(b => b.textContent === text); check(b && !b.disabled, text); b.click(); await delay(20); };
    if (i < 2) {
      await click(m.resourceAttach); check(article.textContent?.includes('Second') && added.length === i, 'Explicit target confirmation');
      await click(m.resourceConfirmAttach); check(added[i]?.taskId === row.taskId && added[i]?.instanceId === instances[1]!.instanceId && added[i]?.expectedRevision === 7, 'Wrong published target');
      check(article.textContent?.includes(m.resourceAttached), 'No result');
    } else if (i === 2) {
      check(article.textContent?.includes(m.resourceRetryPublication), 'No missing-file recovery guidance');
      await click(m.uiRetry); check(retries[0]?.fileId === row.fileId && retries[0]?.versionId === row.versionId && retries[0]?.projectId === row.projectId, 'Retry payload changed');
      await until(() => document.body.textContent?.includes(m.resourceLibraryFull), 'Missing resource capacity guidance');
      check(!document.querySelector('.error-banner button'), 'Full library offered a blind retry');
      await click(m.uiRetry);
      await until(() => retries.length === 2 && !document.body.textContent?.includes(m.resourceLibraryFull), 'Resource capacity error did not clear');
    } else {
      check(article.textContent?.includes(m.resourceCheckPublication) && article.textContent.includes(row.taskId), 'No task-specific recovery guidance');
      check(![...article.querySelectorAll('button')].some(b => b.textContent === m.uiRetry), 'Uncertain publication allowed');
    }
  }
  react.unmount();
}
