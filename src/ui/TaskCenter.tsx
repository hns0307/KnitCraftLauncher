import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { useLauncher } from './launcher-state.js';
import { activeTask } from './task-query.js';
import { InstallTask } from './InstallPanel.js';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import type { TaskSnapshot } from '../shared/contracts/instances.js';

const FILTERS = ['all', 'active', 'recover', 'history'] as const;
const KINDS: Record<TaskSnapshot['kind'], MessageKey> = {
  install: 'taskKindInstall', launch: 'launchGame', stop: 'taskKindStop', download: 'taskKindDownload',
  'mod-check': 'modsCheck', 'mod-install': 'taskKindModInstall', 'distribution-install': 'taskKindDistributionInstall',
};
// Mounting another page of already settled records must not replace the history cursor.
const historicalSettled = (): void => {};

function DistributionRecovery({ taskId, refresh }: { taskId: string; refresh: () => Promise<void> }) {
  const requestId = useRef<string | undefined>(undefined);
  const alive = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<MessageKey>();
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  async function recover(): Promise<void> {
    const bridge = window.oucl;
    if (busy || !bridge?.recoverDistributionExecution) return;
    setBusy(true); setMessage(undefined);
    try {
      const result = await bridge.recoverDistributionExecution(requestId.current ??= crypto.randomUUID(), taskId);
      if (!alive.current) return;
      setMessage(result.ok ? 'distributionRecoveryAccepted' : result.error.messageKey);
      if (result.ok) await refresh();
    } catch { if (alive.current) setMessage('unavailable'); }
    finally { if (alive.current) setBusy(false); }
  }
  return <div>
    <button disabled={busy} onClick={() => { void recover(); }}>{MESSAGES.distributionRecoverTask}</button>
    {message && <p role="status">{MESSAGES[message]}</p>}
  </div>;
}
interface TaskCenterProps {
  focusOnEntry?: boolean;
  distributionExecutionEnabled?: boolean;
  resourcesEnabled?: boolean;
  modsEnabled?: boolean;
}

/** Global, path-free task records. Target identity is shown only when the public contract proves it. */
export function TaskCenter({ focusOnEntry = false, distributionExecutionEnabled = false, resourcesEnabled = true, modsEnabled = true }: TaskCenterProps) {
  const state = useLauncher(); const [shown, setShown] = useState(20);
  const [filter, setFilter] = useState<typeof FILTERS[number]>('all');
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focusOnEntry && heading.current) {
      setFilter('all'); setShown(20);
      heading.current.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [focusOnEntry, state.rootId]);
  const active = state.tasks.filter(activeTask); const recovery = state.tasks.filter(task => task.state === 'needsRecovery');
  const history = state.tasks.filter(task => !activeTask(task) && task.state !== 'needsRecovery');
  const ordered = [...active, ...recovery, ...history];
  const groups = { all: ordered, active, recover: recovery, history };
  const matches = groups[filter];
  const visible = new Set(matches.slice(0, shown));
  // Keep the existing active observers alive when the visible filter changes.
  const mounted = ordered.filter((task, index) => visible.has(task) || index < 20 && activeTask(task));
  if (!state.rootId) return null;
  return <section className="panel" aria-label={MESSAGES.taskCenterTitle} data-task-center>
    <div className="section-heading"><h2 ref={heading} tabIndex={focusOnEntry ? -1 : undefined}>{MESSAGES.taskCenterTitle}</h2>
      <button className="secondary" disabled={state.gameListBusy} onClick={() => { void state.refreshGame(); }}>
        <Icon name="refresh" size={15} />{MESSAGES.taskRefresh}</button></div>
    <div className="task-filters" role="group" aria-label={W.taskFilter}>
      {FILTERS.map(key => <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setShown(20); }}>
        {W[key]} <span>{groups[key].length}</span></button>)}
    </div>
    <p role="status" className="sr-only">{MESSAGES.taskLoadedActive} {active.length} · {MESSAGES.taskRecoveryCount} {recovery.length} · {MESSAGES.taskLoadedHistory} {history.length}</p>
    <p className="storage-note">{MESSAGES.taskCountsHint}</p>
    {state.historyBrowsing && <p className="storage-note">{MESSAGES.taskHistoryBrowsing}</p>}
    {state.historyRestarted && <p role="status" className="storage-note">{MESSAGES.taskHistoryRestarted}</p>}
    {!state.tasksComplete && <p role="status">{MESSAGES.taskListPartial}</p>}
    {state.gameListError && <p role="alert">{MESSAGES[state.gameListError]}</p>}
    {matches.length === 0 && !state.gameListError && !state.gameListBusy
      && <div className="empty-state task-zero"><Icon name="tasks" size={32} />
        {ordered.length === 0 && state.tasksComplete && state.historyComplete
          ? <><h3>{MESSAGES.taskListEmpty}</h3><p>{W.noTasksHint}</p></>
          : <p>{W.noMatchingTasks}</p>}</div>}
    {mounted.map(task => <div className="task-record" key={task.taskId} hidden={!visible.has(task)}>
      <p className="task-kind"><strong>{MESSAGES[KINDS[task.kind]]}</strong><code>{task.taskId}</code>{task.state === 'paused' && <> · {MESSAGES.taskPaused}</>}</p>
      <InstallTask initial={task} onSettled={activeTask(task) ? state.refreshGame : historicalSettled} />
      {task.state === 'needsRecovery' && (task.kind === 'download' && !resourcesEnabled
        || (task.kind === 'mod-check' || task.kind === 'mod-install') && !modsEnabled
        || task.kind === 'distribution-install' && !distributionExecutionEnabled)
        && <p className="storage-note">{MESSAGES.pluginTaskProviderRequired}</p>}
      {distributionExecutionEnabled && task.kind === 'distribution-install' && task.state === 'needsRecovery'
        && <DistributionRecovery taskId={task.taskId} refresh={state.refreshGame} />}
    </div>)}
    {shown < matches.length && <button onClick={() => { setShown(value => value + 20); }}>{MESSAGES.taskShowMore}</button>}
    {!state.tasksComplete && <button disabled={state.gameListBusy} onClick={() => { void state.loadMoreGame(); }}>{MESSAGES.taskLoadPending}</button>}
    {!state.historyComplete && <button disabled={state.gameListBusy} onClick={() => { void state.loadMoreGame(true); }}>{MESSAGES.taskLoadHistory}</button>}
    {state.gameListBusy && <p role="status">{MESSAGES.taskLoading}</p>}
  </section>;
}
