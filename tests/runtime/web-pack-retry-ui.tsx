import { createRoot } from 'react-dom/client';
import type { TaskSnapshot } from '../../src/shared/contracts/instances.js';
import { webFailure } from '../../src/shared/contracts/web-extensions.js';
import type { WebSnapshot } from '../../src/shared/contracts/web-extensions.js';
import { MESSAGES } from '../../src/shared/locales/messages.js';
import { WEB_TEXT } from '../../src/shared/locales/web-extensions.js';
import { WebExtensions } from '../../src/ui/WebExtensions.js';
import { useLauncher } from '../../src/ui/launcher-state.js';

async function until(check: () => unknown, message: string): Promise<void> {
  const timeout = Date.now() + 8000;
  while (!check()) {
    if (Date.now() > timeout) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

function success<T>(data: T) {
  return { contractVersion: 1, requestId: crypto.randomUUID(), ok: true, data } as const;
}

/** Exercises the real download controls, task observer and history link in an isolated Electron renderer. */
export async function verifyWebPackRetry(): Promise<void> {
  const originalId = crypto.randomUUID();
  const downloadId = crypto.randomUUID();
  const original: TaskSnapshot = { taskId: originalId, kind: 'install', state: 'running', stage: 'downloading', revision: 1, bytesDone: 0 };
  const tasks = new Map<string, TaskSnapshot>([[originalId, original]]);
  const snapshot: WebSnapshot = {
    revision: 1, activeId: null, tabs: [], bookmarks: [], popup: null, packImport: true,
    downloads: [{ id: downloadId, filename: 'fixture.mrpack', status: 'ready', fileKind: 'modpack', note: 'packQueued',
      packPreview: { name: 'Pack', minecraft: '1.20.1', loader: 'forge 47.4.28', required: 1, optional: 0, overrides: 2 },
      origin: 'https://example.com', receivedBytes: 16, totalBytes: 16, packTaskId: originalId }],
  };
  let listener: ((task: TaskSnapshot) => void) | undefined;
  let forgeEnabled = false;
  const bridge = {
    async webExtensions(action) {
      if (action.kind === 'installPack') {
        if (action.downloadId !== downloadId || action.name !== 'Retry Pack') throw new Error('Incorrect retry payload');
        if (!forgeEnabled) return webFailure(crypto.randomUUID(), 'UNSUPPORTED_IMPORT');
        const taskId = crypto.randomUUID();
        tasks.set(taskId, { ...original, taskId });
        snapshot.downloads[0]!.packTaskId = taskId;
        snapshot.revision++;
      }
      return success(structuredClone(snapshot));
    },
    async getTask(id) { return success({ snapshot: tasks.get(id)! }); },
    async controlTask(taskId, action) {
      if (taskId !== originalId || action !== 'cancel' || !listener) throw new Error('Unexpected cancellation');
      const cancelling = { ...original, state: 'cancelling', revision: 2 } as const;
      tasks.set(taskId, cancelling);
      listener(cancelling);
      return success({ taskId, accepted: true, state: cancelling.state } as const);
    },
    async subscribeTask(id, callback) {
      listener = callback;
      return { result: success({ subscriptionId: crypto.randomUUID(), seq: 0, snapshot: tasks.get(id)! }), dispose: () => { listener = undefined; } };
    },
  } satisfies Pick<NonNullable<Window['oucl']>, 'webExtensions' | 'getTask' | 'controlTask' | 'subscribeTask'>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  useLauncher.getState().setRoot(crypto.randomUUID());
  const root = createRoot(document.getElementById('root')!);
  const button = (title: string) => [...document.querySelectorAll('button')].find(item => item.textContent === title);
  const retry = () => button(WEB_TEXT.retryPack);
  try {
    root.render(<WebExtensions enabled instances={[]} />);
    await until(() => button(WEB_TEXT.viewPackTask), 'Missing link to the previous task');
    if (retry()) throw new Error('Unknown state allowed a duplicate import');
    document.querySelector('summary')!.click();
    await until(() => listener && button(MESSAGES.cancelTask), 'Missing task cancellation control');
    if (retry()) throw new Error('Active task allowed a duplicate import');
    button(MESSAGES.cancelTask)!.click();
    await until(() => document.querySelector('[data-task-state="cancelling"]'), 'Cancel did not reach the original task');
    if (retry()) throw new Error('The task is still cancelling');
    const cancelled = { ...original, revision: 3, state: 'cancelled', stage: 'cancelled' } as const;
    tasks.set(originalId, cancelled);
    listener!(cancelled);
    await until(retry, 'Cancellation did not expose the retry form');
    snapshot.packImport = false;
    snapshot.revision++;
    await until(() => document.body.textContent?.includes(WEB_TEXT.packExport), 'Missing export option without pack import');
    if (retry() || !button(WEB_TEXT.viewPackTask) || !button(WEB_TEXT.export)) throw new Error('Unexpected disabled import controls');
    snapshot.packImport = true;
    snapshot.revision++;
    await until(retry, 'Re-enabling pack import did not restore the retry form');
    const input = document.querySelector<HTMLInputElement>('.web-library input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Retry Pack');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 10));
    retry()!.click();
    await until(() => document.querySelector('[role="alert"]')?.textContent === WEB_TEXT.packUnsupported,
      'A disabled loader did not explain how to retry');
    if (!retry() || document.querySelector('code')?.textContent !== originalId) throw new Error('Rejected retry lost the previous task');
    forgeEnabled = true;
    retry()!.click();
    await until(() => tasks.size === 2 && !retry() && document.querySelector('code')?.textContent === snapshot.downloads[0]!.packTaskId,
      'Retry did not bind to a new task');
    button(WEB_TEXT.viewPackTask)!.click();
    if (useLauncher.getState().page !== 'tasks' || tasks.get(originalId)?.state !== 'cancelled') throw new Error('Missing history after retry');
  } finally { root.unmount(); }
}
