import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { catalogFailure } from '../../src/shared/contracts/catalog.js';
import { instanceFailure } from '../../src/shared/contracts/instances.js';
import type { InstancePayloads, InstallStage, TaskSnapshot } from '../../src/shared/contracts/instances.js';
import { loaderFailure } from '../../src/shared/contracts/loaders.js';
import { installAlternativeLabel, MESSAGES } from '../../src/shared/locales/messages.js';
import { InstallPanel } from '../../src/ui/InstallPanel.js';
import { TaskCenter } from '../../src/ui/TaskCenter.js';
import { useLauncher } from '../../src/ui/launcher-state.js';
import { VersionCatalog } from '../../src/ui/VersionCatalog.js';

type InstallInput = InstancePayloads['instances:create'];

function success<T>(data: T, requestId: string = crypto.randomUUID()) {
  return { contractVersion: 1, requestId, ok: true, data } as const;
}

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function waitFor(condition: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 8000;
  while (!condition()) {
    check(Date.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

function holdResponse() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

/** Runs the catalog, install form and task center with controlled metadata and task replies. */
export async function verifyInstallRetry(): Promise<void> {
  const input: InstallInput = { rootId: crypto.randomUUID(), mcVersionId: '1.20.1', displayName: 'Retry fixture', isolation: 'off' };
  const tasks = new Map<string, TaskSnapshot>();
  const accepted = new Map<string, string>();
  const listeners = new Map<string, (snapshot: TaskSnapshot) => void>();
  const submissions: { requestId: string; input: InstallInput; taskId: string }[] = [];
  const firstJava25 = holdResponse();
  const staleJava25 = holdResponse();
  let java25Checks = 0;
  let java17Checks = 0;
  let failLoaderCatalog = false;

  function snapshot(taskId: string): TaskSnapshot {
    const task = tasks.get(taskId);
    if (!task) throw new Error(`Unknown fixture task ${taskId}`);
    return task;
  }

  function transition(taskId: string, state: TaskSnapshot['state'], stage: InstallStage): void {
    const previous = snapshot(taskId);
    const task = { ...previous, state, stage, revision: previous.revision + 1 };
    tasks.set(taskId, task);
    listeners.get(taskId)?.(task);
  }

  const bridge = {
    catalog: async () => {
      const stamp = new Date().toISOString();
      return success({ page: { items: ['26.1', '1.20.1'].map(mcVersionId => ({
        mcVersionId, type: 'release' as const, releaseTime: stamp, status: 'candidate' as const,
      })) }, fetchedAt: stamp, cached: false });
    },
    installRequirements: async ({ mcVersionId }) => {
      if (mcVersionId === '26.1') {
        java25Checks++;
        await (java25Checks === 1 ? firstJava25.promise : staleJava25.promise);
        return success({ javaMajor: 25, source: 'official' as const });
      }
      check(mcVersionId === input.mcVersionId, 'Unexpected Minecraft version');
      if (++java17Checks === 1) return catalogFailure(crypto.randomUUID(), 'CATALOG_UNAVAILABLE', crypto.randomUUID());
      return success({ javaMajor: 17, source: 'official' as const });
    },
    loaderVersions: async ({ minecraftVersion, loader }) => {
      check(minecraftVersion === '1.20.1' && loader === 'fabric', 'Only an eligible combination should query a loader catalog');
      if (failLoaderCatalog) return loaderFailure<'loaders:versions'>(crypto.randomUUID(), 'NETWORK_FAILED', crypto.randomUUID());
      return success({ items: [{ loaderVersion: '0.16.14', stable: true, support: 'unverified' as const }] });
    },
    createInstance: async (requestId, input) => {
      let taskId = accepted.get(requestId);
      if (!taskId) {
        taskId = crypto.randomUUID();
        accepted.set(requestId, taskId);
        tasks.set(taskId, { taskId, kind: 'install', state: 'running', stage: 'metadata', revision: 1, bytesDone: 0 });
      }
      submissions.push({ requestId, input, taskId });
      if (submissions.length === 1) return instanceFailure<'instances:create'>(requestId, 'TIMEOUT', crypto.randomUUID());
      return success({ taskId }, requestId);
    },
    listTasks: async ({ state }) => success({ items: [...tasks.values()].filter(task => !state || task.state === state) }),
    listInstances: async () => success({ items: [] }),
    listInstancesV2: async () => ({ contractVersion: 2, requestId: crypto.randomUUID(), ok: true, data: { items: [] } }),
    getTask: async taskId => success({ snapshot: snapshot(taskId) }),
    subscribeTask: async (taskId, listener) => {
      listeners.set(taskId, listener);
      return { result: success({ subscriptionId: crypto.randomUUID(), snapshot: snapshot(taskId), seq: 0 }),
        dispose: () => { if (listeners.get(taskId) === listener) listeners.delete(taskId); } };
    },
    controlTask: async (taskId, action) => {
      check(action === 'cancel', 'Expected the task center to request cancellation');
      transition(taskId, 'cancelling', 'metadata');
      return success({ taskId, state: 'cancelling', accepted: true });
    },
  } satisfies Pick<NonNullable<Window['oucl']>, 'catalog' | 'installRequirements' | 'loaderVersions' | 'createInstance'
    | 'listInstances' | 'listInstancesV2' | 'listTasks' | 'getTask' | 'subscribeTask' | 'controlTask'>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  useLauncher.getState().setRoot(input.rootId);
  function Fixture() {
    const [selected, setSelected] = useState<string>();
    return <>
      <VersionCatalog enabled selected={selected} onSelect={setSelected} />
      <InstallPanel enabled loadersEnabled rootId={input.rootId} versionId={selected} onSelectVersion={setSelected} />
      <TaskCenter />
    </>;
  }
  createRoot(document.getElementById('root')!).render(<Fixture />);

  const submit = () => document.querySelector<HTMLButtonElement>('.install-confirm button.primary')!;
  const card = (taskId: string) => document.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
  const formText = () => document.querySelector('.install-confirm')?.textContent ?? '';
  const formButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.install-confirm button')].find(button => button.textContent === label);
  const versionButton = (version: string) => [...document.querySelectorAll('.version-list li')]
    .find(item => item.querySelector('strong')?.textContent === version)?.querySelector<HTMLButtonElement>('button');
  const chooseLoader = (loader: string) => {
    const select = document.querySelector<HTMLSelectElement>('.install-confirm label select')!;
    select.value = loader;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  await waitFor(() => !!versionButton('26.1'), 'The Minecraft catalog did not load');
  versionButton('26.1')!.click();
  await waitFor(() => java25Checks === 1 && formText().includes(MESSAGES.installJavaChecking), 'Java metadata checking was not visible');
  check(submit().disabled, 'An unchecked version must not be installable');
  firstJava25.resolve();
  await waitFor(() => formText().includes('官方元数据要求 Java 25。') && formText().includes(MESSAGES.installJavaUnavailable),
    'Minecraft 26.1 did not show Java 25 and the launcher support limit');
  check(submit().disabled, 'Java 25 must block the install form');
  submit().click();
  check(submissions.length === 0, 'A blocked selection submitted an install task');

  const alternative = formButton(installAlternativeLabel('1.20.1', MESSAGES.uiVanilla));
  check(!!alternative, 'A supported vanilla version must be offered');
  alternative!.click();
  await waitFor(() => formText().includes(MESSAGES.installJavaUnknown), 'Failed Java metadata should show an explicit unknown state');
  check(submit().disabled, 'Unknown Java needs to keep the submit button disabled');
  formButton(MESSAGES.installJavaRetry)!.click();
  await waitFor(() => !submit().disabled && formText().includes('官方元数据要求 Java 17。') && formText().includes(MESSAGES.installVanillaCompatible),
    'Minecraft 1.20.1 vanilla did not become installable after retry');

  async function chooseUnsupportedNeoForge(): Promise<void> {
    chooseLoader('neoforge');
    await waitFor(() => formText().includes(MESSAGES.loaderVersionUnsupported), 'NeoForge 1.20.1 should show the incompatibility message');
    check(submit().disabled && !!formButton(installAlternativeLabel('1.21.1', 'NeoForge')), 'NeoForge must offer its supported Minecraft version');
    check(!formText().includes(MESSAGES.installVanillaCompatible) && !formText().includes(MESSAGES.installLoaderCompatible),
      'The incompatible combination still shows feedback for the previous loader');
  }

  async function chooseVanilla(): Promise<void> {
    chooseLoader('vanilla');
    await waitFor(() => !submit().disabled, 'Vanilla should allow confirmation after switching loaders');
    check(formText().includes(MESSAGES.installVanillaCompatible) && !formText().includes(MESSAGES.loaderVersionUnsupported)
      && !document.querySelector('.install-confirm [role="alert"]'), 'Vanilla still shows feedback for the previous loader');
  }

  await chooseUnsupportedNeoForge();
  await chooseVanilla();
  await chooseUnsupportedNeoForge();
  chooseLoader('fabric');
  await waitFor(() => !submit().disabled && formText().includes(MESSAGES.installLoaderCompatible), 'A compatible loader from the catalog did not become installable');
  check(!formText().includes(MESSAGES.loaderVersionUnsupported), 'Fabric still shows the previous incompatibility message');
  await chooseUnsupportedNeoForge();
  await chooseVanilla();

  failLoaderCatalog = true;
  chooseLoader('fabric');
  await waitFor(() => formText().includes(MESSAGES.resourceNetworkFailed), 'A failed Fabric catalog request should show its error');
  check(submit().disabled, 'A failed loader catalog must block confirmation');
  await chooseVanilla();

  versionButton('26.1')!.click();
  await waitFor(() => java25Checks === 2 && submit().disabled, 'Changing version must immediately discard the completed Java check');
  versionButton('1.20.1')!.click();
  await waitFor(() => java17Checks === 3 && !submit().disabled, 'Changing back to a supported version should allow installation');
  staleJava25.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  check(!submit().disabled && !formText().includes('Java 25'), 'A stale Java result changed the current Minecraft version');

  await waitFor(() => submit()?.disabled === false, 'Install form did not become ready');
  const name = document.querySelector<HTMLInputElement>('.install-confirm input')!;
  const isolation = document.querySelector<HTMLSelectElement>('.install-confirm > select')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, input.displayName);
  name.dispatchEvent(new Event('input', { bubbles: true }));
  isolation.value = input.isolation;
  isolation.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 0));

  submit().click();
  await waitFor(() => document.querySelector('.install-confirm [role="alert"]')?.textContent === MESSAGES.timeout && !submit().disabled,
    'A timed-out admission should allow the original request to be retried');
  submit().click();
  await waitFor(() => submissions.length === 2, 'Admission was not retried');
  const first = submissions[0]!;
  check(submissions[1]?.requestId === first.requestId && submissions[1].taskId === first.taskId, 'A timed-out admission must reuse its request');
  await waitFor(() => card(first.taskId)?.dataset.taskState === 'running', 'The accepted task was not visible');
  check(submit().disabled, 'An accepted running task must keep the form locked');
  transition(first.taskId, 'failing', 'metadata');
  await waitFor(() => card(first.taskId)?.dataset.taskState === 'failing', 'The failing task was not visible');
  check(submit().disabled, 'The form unlocked before failure cleanup finished');
  transition(first.taskId, 'failed', 'failed');
  await waitFor(() => card(first.taskId)?.dataset.taskState === 'failed' && !submit().disabled, 'A failed task did not unlock the unchanged form');

  submit().click();
  await waitFor(() => submissions.length === 3, 'The failed task could not be retried');
  const second = submissions[2]!;
  const cancel = () => [...(card(second.taskId)?.querySelectorAll('button') ?? [])].find(button => button.textContent === MESSAGES.cancelTask);
  await waitFor(() => !!cancel(), 'The retried task did not become cancellable');
  cancel()!.click();
  await waitFor(() => card(second.taskId)?.dataset.taskState === 'cancelling', 'The cancelling task was not visible');
  check(submit().disabled, 'The form unlocked before cancellation cleanup finished');
  transition(second.taskId, 'cancelled', 'cancelled');
  await waitFor(() => card(second.taskId)?.dataset.taskState === 'cancelled' && !submit().disabled, 'A cancelled task did not unlock the unchanged form');

  submit().click();
  await waitFor(() => submissions.length === 4, 'The cancelled task could not be retried');
  const third = submissions[3]!;
  check(new Set([first, second, third].map(attempt => attempt.requestId)).size === 3, 'Each new attempt needs a fresh request ID');
  check(new Set([first, second, third].map(attempt => attempt.taskId)).size === 3, 'Each new attempt needs a separate task');
  check(submissions.every(attempt => JSON.stringify(attempt.input) === JSON.stringify(input)), 'The original install parameters changed');
  transition(third.taskId, 'completed', 'completed');
  await waitFor(() => card(third.taskId)?.dataset.taskState === 'completed', 'The completed retry was not visible');
  check(submit().disabled, 'A completed task must keep the unchanged form locked');
  check(card(first.taskId)?.dataset.taskState === 'failed' && card(second.taskId)?.dataset.taskState === 'cancelled',
    'Previous tasks must remain visible alongside the completed retry');
}
