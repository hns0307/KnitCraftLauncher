import { createRoot } from 'react-dom/client';
import type { LauncherBridge } from '../../src/shared/contracts/handshake.js';
import type { InstanceSummary } from '../../src/shared/contracts/instances.js';
import type { AccountSummary } from '../../src/shared/contracts/profiles.js';
import { MESSAGES } from '../../src/shared/locales/messages.js';
import { App } from '../../src/ui/App.js';
import { useLauncher } from '../../src/ui/launcher-state.js';

const success = <T,>(data: T) => ({ contractVersion: 1, ok: true, requestId: crypto.randomUUID(), data } as const);
const guideButtons = '.first-run-guide button';

function button(selector: string, label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>(selector)].find(item =>
    item.textContent?.trim() === label && !item.disabled && !item.closest('[hidden]'));
}

async function until<T>(read: () => T | undefined | false, detail: string): Promise<T> {
  const deadline = Date.now() + 6000;
  for (;;) {
    const result = read();
    if (result) return result;
    if (Date.now() >= deadline) throw new Error(detail);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

async function click(selector: string, label: string) {
  const item = await until(() => button(selector, label), 'Missing button ' + label);
  item.click();
}

function fill(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export async function verifyFirstRun() {
  const rootId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const instance: InstanceSummary = { instanceId: crypto.randomUUID(), displayName: 'First world', mcVersionId: '1.20.1',
    isolation: 'on', state: 'ready', revision: 1 };
  const settings = { revision: 1, rootId, memoryMiB: 2048, isolationDefault: true, theme: 'system' as const };
  const date = '2026-12-02T00:00:00.000Z';
  let accounts: AccountSummary[] = [];
  let onlineRequests = 0;
  let instances: InstanceSummary[] = [];
  const bridge = {
    handshake: async () => success({ selectedVersion: 1, sessionId: crypto.randomUUID(), capabilities: [
      'roots.v1', 'settings.v1', 'accounts.v1', 'catalog.v1', 'instances.v1', 'tasks.v1', 'resources.v1',
    ] }),
    getSettings: async () => success(settings),
    listRoots: async () => success({ items: [{ rootId, label: 'Fixture root', available: true }] }),
    listAccounts: async () => success({ items: accounts }),
    // The minimal build ships the bridge but does not enable the online account plugin.
    onlineAccounts: async () => { onlineRequests++; throw new Error('Online accounts are disabled'); },
    createOfflineAccount: async (_requestId, draft) => {
      const account: AccountSummary = { ...draft, accountId, kind: 'offline', ready: true };
      accounts = [account];
      return success({ account });
    },
    catalog: async () => success({ cached: true, fetchedAt: date, page: { items: [
      { mcVersionId: instance.mcVersionId, type: 'release' as const, releaseTime: date, status: 'verified' as const },
    ] } }),
    installRequirements: async () => success({ javaMajor: 17, source: 'official' as const }),
    listInstances: async () => success({ items: instances }),
    listInstancesV2: async () => ({ ...success({ items: [] }), contractVersion: 2 as const }),
    listTasks: async () => success({ items: [] }),
    resourceLibrary: async () => success({ items: [] }),
  } satisfies Partial<LauncherBridge>;

  const node = document.getElementById('root');
  if (!node) throw new Error('Missing fixture root');
  Object.defineProperty(window, 'oucl', { value: bridge });
  const react = createRoot(node);
  react.render(<App />);
  try {
    await until(() => useLauncher.getState().instancesComplete, 'Did not read the empty game directory');
    await click(guideButtons, MESSAGES.firstRunCreateAccount);
    const nickname = await until(() => {
      const input = document.activeElement;
      return input instanceof HTMLInputElement && input.matches('.account-form input') && input;
    }, 'The create account action did not focus the form');
    fill(nickname, 'First player');
    fill(nickname.form!.querySelectorAll('input')[1]!, 'FirstPlayer');
    await click('.account-form button', MESSAGES.accountCreate);
    await until(() => button(guideButtons, MESSAGES.uiInstallMinecraft), 'The guide ended before the first install');
    if (onlineRequests || useLauncher.getState().profileError) throw new Error('Offline setup queried disabled online accounts');
    if (button(guideButtons, MESSAGES.firstRunContinue)) throw new Error('The guide marked an empty library as complete');

    await click(guideButtons, MESSAGES.firstRunSkip);
    await until(() => button('.first-run-reopen', MESSAGES.firstRunReopen), 'Skipping did not close the guide');
    if (button('.character-card button', MESSAGES.launchGame)) throw new Error('An empty library offered launch');
    await click('.selected-instance button', MESSAGES.uiInstallMinecraft);
    await click('.download-tabs button', MESSAGES.uiLibrary);
    await click('.top-nav button', MESSAGES.uiHome);
    await click('.first-run-reopen', MESSAGES.firstRunReopen);
    if (useLauncher.getState().rootId !== rootId || useLauncher.getState().accountId !== accountId) {
      throw new Error('Skipping and reopening changed the root or account');
    }
    await click(guideButtons, MESSAGES.uiInstallMinecraft);
    await click('.version-list button', MESSAGES.selectVersion);
    await until(() => button('.install-confirm button', MESSAGES.installConfirm), 'Minecraft version selection did not prepare installation');

    const cancelled: InstanceSummary = { ...instance, instanceId: crypto.randomUUID(), state: 'cancelled' };
    instances = [cancelled];
    await click('.top-nav button', MESSAGES.uiHome);
    await click(guideButtons, MESSAGES.firstRunRetry);
    await until(() => useLauncher.getState().instanceId === cancelled.instanceId, 'Missing cancelled first attempt');
    if (button('.character-card button', MESSAGES.launchGame)) throw new Error('Cancelled instance offered launch');
    instances = [cancelled, instance];
    await click(guideButtons, MESSAGES.firstRunRetry);
    await until(() => button('.launch-controls button', MESSAGES.launchGame), 'Ready instance did not offer launch');
    if (button(guideButtons, MESSAGES.uiInstallMinecraft)) throw new Error('Guide still offers first install with a ready instance');
    await click(guideButtons, MESSAGES.firstRunContinue);
    await click('.first-run-reopen', MESSAGES.firstRunReopen);
    if (useLauncher.getState().instanceId !== instance.instanceId || useLauncher.getState().accountId !== accountId) {
      throw new Error('Reopening changed the selected instance or account');
    }

    const choose = (id: string) => document.querySelector<HTMLButtonElement>('[data-instance-id="' + id + '"]')!.click();
    choose(cancelled.instanceId);
    await until(() => document.querySelector('.first-run-guide')?.textContent?.includes(MESSAGES.selectedInstanceUnavailable),
      'An unavailable explicit selection did not request reselection');
    if (button(guideButtons, MESSAGES.firstRunContinue) || button('.character-card button', MESSAGES.launchGame)) {
      throw new Error('Guide or launch silently used another ready instance');
    }
    choose(instance.instanceId);
    await until(() => button('.launch-controls button', MESSAGES.launchGame), 'Explicit reselection did not restore launch');
  } finally {
    react.unmount();
  }
}
