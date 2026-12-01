import { createRoot } from 'react-dom/client';
import { instanceFailure } from '../../src/shared/contracts/instances.js';
import type { InstancePayloads, InstallStage, TaskSnapshot } from '../../src/shared/contracts/instances.js';
import { MESSAGES } from '../../src/shared/locales/messages.js';
import { InstallPanel } from '../../src/ui/InstallPanel.js';
import { TaskCenter } from '../../src/ui/TaskCenter.js';
import { useLauncher } from '../../src/ui/launcher-state.js';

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

/** Runs the real install form and task center with controlled task replies and events. */
export async function verifyInstallRetry(): Promise<void> {
  const input: InstallInput = { rootId: crypto.randomUUID(), mcVersionId: '1.20.1', displayName: 'Retry fixture', isolation: 'off' };
  const tasks = new Map<string, TaskSnapshot>();
  const accepted = new Map<string, string>();
  const listeners = new Map<string, (snapshot: TaskSnapshot) => void>();
  const submissions: { requestId: string; input: InstallInput; taskId: string }[] = [];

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
  } satisfies Pick<NonNullable<Window['oucl']>, 'createInstance' | 'listInstances' | 'listInstancesV2' | 'listTasks' | 'getTask' | 'subscribeTask' | 'controlTask'>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  useLauncher.getState().setRoot(input.rootId);
  createRoot(document.getElementById('root')!).render(<>
    <InstallPanel enabled loadersEnabled={false} rootId={input.rootId} versionId={input.mcVersionId} />
    <TaskCenter />
  </>);

  const submit = () => document.querySelector<HTMLButtonElement>('.install-confirm button.primary')!;
  const card = (taskId: string) => document.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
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
