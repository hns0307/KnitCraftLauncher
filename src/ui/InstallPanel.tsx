import { Icon } from './Icon.js';
import { openPreferences } from './workspace-navigation.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { installAlternativeLabel, installJavaDetail, memoryLimitDetail, MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import type { InstallRequirements } from '../shared/contracts/catalog.js';
import { isSupportedJavaMajor } from '../shared/contracts/java-versions.js';
import type { InstallStage, InstanceBridge, TaskSnapshot } from '../shared/contracts/instances.js';
import { TaskObserverPool } from './task-observer.js';
import type { TaskObservation } from './task-observer.js';
import { canRequestTaskCancellation } from './task-controls.js';
import { rendererTaskReads } from './task-query.js';
import { instanceFailure } from '../shared/contracts/instances.js';
import { useLauncher } from './launcher-state.js';
import type { LoaderKind, LoaderVersionItem } from '../shared/contracts/loaders.js';
import { canInstallLoaderMinecraft, LOADER_INSTALL_TARGETS, preferredLoaderVersion } from '../shared/contracts/loader-targets.js';

const STAGE_MESSAGES: Record<InstallStage, MessageKey> = { metadata: 'stageMetadata', downloading: 'stageDownloading', materializing: 'stageMaterializing',
  committing: 'stageCommitting', completed: 'stageCompleted', failed: 'stageFailed', cancelled: 'stageCancelled', needsRecovery: 'stageRecovery', queued: 'stageQueued', preparing: 'stagePreparing' };
function bytes(value: number): string {
  const units = [MESSAGES.byteUnit, MESSAGES.kilobyteUnit, MESSAGES.megabyteUnit, MESSAGES.gigabyteUnit]; let unit = 0; let number = value;
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit++; }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(number)} ${units[unit]}`;
}
function terminal(snapshot: TaskSnapshot): boolean { return ['completed', 'failed', 'cancelled', 'needsRecovery'].includes(snapshot.state); }
function canRetryInstall(snapshot: TaskSnapshot): boolean {
  return snapshot.kind === 'install' && (snapshot.state === 'failed' || snapshot.state === 'cancelled');
}
function taskLabel(snapshot: TaskSnapshot): MessageKey {
  if (snapshot.kind === 'launch' || snapshot.kind === 'stop') {
    if (snapshot.state === 'cancelled') return 'stageCancelled';
    if (snapshot.state === 'needsRecovery') return 'stageRecovery';
    if (snapshot.kind === 'launch') return snapshot.state === 'completed' ? 'launchTaskDone' : snapshot.state === 'failed' ? 'launchTaskFailed' : 'launchTaskPending';
    return snapshot.state === 'completed' ? 'stopTaskDone' : snapshot.state === 'failed' ? 'stopTaskFailed' : 'stopTaskPending';
  }
  if (snapshot.kind === 'mod-install') return snapshot.state === 'completed' ? 'modsInstalled'
    : snapshot.state === 'failed' ? 'modsInstallFailed' : snapshot.state === 'cancelled' ? 'modsInstallCancelled'
      : snapshot.state === 'needsRecovery' ? 'modsInstallRecovery' : 'modsInstalling';
  if (snapshot.kind !== 'mod-check') return STAGE_MESSAGES[snapshot.stage];
  return snapshot.state === 'completed' ? 'modsCheckCompleted' : snapshot.state === 'failed' ? 'modsCheckFailed'
    : snapshot.state === 'cancelled' ? 'modsCheckCancelled' : snapshot.state === 'needsRecovery' ? 'modsCheckRecovery' : 'modsChecking';
}

let observationContext: { bridge: InstanceBridge; rootId: string | undefined; pool: TaskObserverPool; visibility: () => void } | undefined;
function taskPool(bridge: InstanceBridge, rootId: string | undefined): TaskObserverPool {
  if (observationContext?.bridge === bridge && observationContext.rootId === rootId) return observationContext.pool;
  if (observationContext) { observationContext.pool.close(); document.removeEventListener('visibilitychange', observationContext.visibility); }
  const valid = (): boolean => observationContext?.pool === pool && !document.hidden;
  const pool = new TaskObserverPool({
    getTask: async taskId => await rendererTaskReads.run(() => bridge.getTask(taskId), valid)
      ?? instanceFailure<'tasks:get'>(crypto.randomUUID(), 'UNAVAILABLE', crypto.randomUUID()),
    subscribeTask: async (taskId, listener) => await rendererTaskReads.run(() => bridge.subscribeTask(taskId, listener), valid)
      ?? { result: instanceFailure<'tasks:subscribe'>(crypto.randomUUID(), 'UNAVAILABLE', crypto.randomUUID()), dispose: () => {} },
  }, bridge); const visibility = (): void => { pool.setVisible(!document.hidden); };
  visibility(); document.addEventListener('visibilitychange', visibility);
  observationContext = { bridge, rootId, pool, visibility }; return pool;
}

export function InstallTask({ initial, onSettled }: { initial: TaskSnapshot; onSettled: (snapshot: TaskSnapshot) => void }) {
  const [snapshot, setSnapshot] = useState(initial); const [error, setError] = useState<MessageKey>(); const [cancelling, setCancelling] = useState(false);
  const rootId = useLauncher(state => state.rootId);
  const [observation, setObservation] = useState<TaskObservation>({ snapshot: initial, connection: 'unconfirmed' });
  const reconnect = useRef<(() => void) | undefined>(undefined);
  useEffect(() => { setSnapshot(current => initial.revision >= current.revision ? initial : current); }, [initial]);
  useEffect(() => {
    if (!window.oucl) return;
    const observer = taskPool(window.oucl, rootId).observe(initial, value => {
      setObservation(value); setSnapshot(current => value.snapshot.revision >= current.revision ? value.snapshot : current);
    });
    reconnect.current = observer.reconnect;
    return () => { reconnect.current = undefined; observer.dispose(); };
  }, [initial.taskId, rootId]);
  useEffect(() => { if (terminal(snapshot)) onSettled(snapshot); }, [snapshot.state, onSettled]);
  async function cancel(): Promise<void> {
    if (!window.oucl || cancelling) return; setCancelling(true); setError(undefined);
    try { const result = await window.oucl.controlTask(snapshot.taskId, 'cancel');
      if (!result.ok) { setError(result.error.code === 'CANCEL_TOO_LATE' ? 'taskCancelTooLate' : result.error.messageKey); setCancelling(false); }
    } catch { setError('unavailable'); setCancelling(false); }
  }
  const message = snapshot.kind === 'install' && snapshot.state === 'needsRecovery' ? 'installRecoveryAdvice' : error ?? snapshot.error?.messageKey;
  return <article className="install-task" data-task-id={snapshot.taskId} data-task-state={snapshot.state}>
    <div className="task-heading"><strong>{MESSAGES[taskLabel(snapshot)]}</strong>
      {canRequestTaskCancellation(snapshot, observation.connection) && <button disabled={cancelling} onClick={() => { void cancel(); }}>{MESSAGES[snapshot.kind === 'install' ? 'cancelTask' : 'taskCancelGeneric']}</button>}
    </div>
    {snapshot.bytesTotal !== undefined && <><progress max={snapshot.bytesTotal || 1} value={snapshot.bytesDone} /><p className="storage-note">{MESSAGES.preparedBytes} {bytes(snapshot.bytesDone)} / {bytes(snapshot.bytesTotal)}</p></>}
    {(cancelling || snapshot.state === 'cancelling') && !terminal(snapshot) && <p role="status">{MESSAGES[snapshot.kind === 'install' ? 'cancellingTask' : 'taskCancellingGeneric']}</p>}
    <p className="storage-note" role="status" data-observation-state={observation.connection}>
      {MESSAGES[observation.connection === 'confirmed' ? 'taskObservationConfirmed' : observation.connection === 'connecting' || observation.connection === 'rechecking' ? 'taskObservationChecking' : 'taskObservationUnconfirmed']}
      {observation.lastConfirmedAt !== undefined && <> · {MESSAGES.taskObservationLastConfirmed} {new Date(observation.lastConfirmedAt).toLocaleTimeString()}</>}
      {observation.code === 'TASK_NOT_FOUND' && <> · {MESSAGES.taskObservationNotFound}</>}
      {observation.code === 'ROOT_UNAVAILABLE' && <> · {MESSAGES.rootUnavailable}</>}
    </p>
    {(observation.connection === 'unavailable' || observation.connection === 'unconfirmed') && <button onClick={() => { reconnect.current?.(); }}>{MESSAGES.taskObservationReconnect}</button>}
    {message && <p role="alert" className="form-error">{MESSAGES[message]} {snapshot.error?.memoryLimit && memoryLimitDetail(snapshot.error.memoryLimit.requestedMiB, snapshot.error.memoryLimit.maximumMiB)}</p>}
  </article>;
}

const ALL_LOADERS: readonly LoaderKind[] = ['fabric', 'quilt', 'forge', 'neoforge'];
const LOADER_NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
const VANILLA_ALTERNATIVE = '1.20.1';
type RequirementsCheck = { versionId: string; refresh: number } & ({ data: InstallRequirements } | { error: MessageKey });
type LoaderCatalog = { key: string } & ({ items: LoaderVersionItem[] } | { error: MessageKey });

/** Checks the selected combination before requesting an instance installation. */
export function InstallPanel({ enabled, loadersEnabled, rootId, versionId, onSelectVersion, loaderKinds = ALL_LOADERS }: {
  enabled: boolean; loadersEnabled: boolean; loaderKinds?: readonly LoaderKind[]; rootId: string | undefined;
  versionId: string | undefined; onSelectVersion: (versionId: string) => void;
}) {
  const { settings, tasks, refreshGame } = useLauncher();
  const [displayName, setDisplayName] = useState(''); const [isolation, setIsolation] = useState<'on' | 'off'>('on');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<MessageKey>();
  const [loader, setLoader] = useState<'vanilla' | LoaderKind>('vanilla');
  const [requirementsCheck, setRequirementsCheck] = useState<RequirementsCheck>();
  const [requirementsRefresh, setRequirementsRefresh] = useState(0);
  const [loadedCatalog, setLoadedCatalog] = useState<LoaderCatalog>();
  const [loaderVersion, setLoaderVersion] = useState(''); const [loaderRefresh, setLoaderRefresh] = useState(0);
  const requestId = useRef<string | undefined>(undefined);
  const [acceptedTask, setAcceptedTask] = useState<{ requestId: string; taskId: string }>();
  const clearSubmission = useCallback(() => {
    requestId.current = undefined;
    setAcceptedTask(undefined);
  }, []);
  const availableLoader = loader === 'vanilla' || loadersEnabled && loaderKinds.includes(loader);
  const target = loader === 'vanilla' ? undefined : LOADER_INSTALL_TARGETS[loader];
  const loaderSupported = loader === 'vanilla' || !!versionId && canInstallLoaderMinecraft(loader, versionId);
  const requirements = requirementsCheck?.versionId === versionId && requirementsCheck?.refresh === requirementsRefresh ? requirementsCheck : undefined;
  const java = requirements && 'data' in requirements ? requirements.data : undefined;
  const javaSupported = java !== undefined && isSupportedJavaMajor(java.javaMajor);
  const catalogKey = `${loader}:${versionId}:${loaderRefresh}`;
  const catalog = loadedCatalog?.key === catalogKey && javaSupported && availableLoader && loaderSupported ? loadedCatalog : undefined;
  const loaderVersions = catalog && 'items' in catalog ? catalog.items : [];
  const loaderReady = availableLoader && loaderSupported && (loader === 'vanilla' || loaderVersions.some(item => item.loaderVersion === loaderVersion));
  const canSubmit = javaSupported && loaderReady && !!rootId && !!displayName.trim() && !busy && !acceptedTask;
  const knownIncompatible = java !== undefined && !javaSupported || !availableLoader || !loaderSupported || !!catalog && 'items' in catalog && loaderVersions.length === 0;
  const alternativeLoader = availableLoader && target && target.minecraftVersion !== versionId ? loader : 'vanilla';
  const alternativeVersion = alternativeLoader === 'vanilla' ? VANILLA_ALTERNATIVE : LOADER_INSTALL_TARGETS[alternativeLoader].minecraftVersion;
  const retryableTaskListed = !!acceptedTask && tasks.some(task => task.taskId === acceptedTask.taskId && canRetryInstall(task));
  useEffect(() => { setDisplayName(versionId ?? ''); clearSubmission(); setError(undefined); }, [versionId, rootId, clearSubmission]);
  useEffect(() => { setIsolation(settings?.isolationDefault === false ? 'off' : 'on'); }, [versionId, settings?.isolationDefault]);
  useEffect(() => {
    const bridge = window.oucl;
    if (!enabled || !rootId || !bridge || !acceptedTask || requestId.current !== acceptedTask.requestId) return;
    const unlock = (): void => { if (requestId.current === acceptedTask.requestId) clearSubmission(); };
    if (retryableTaskListed) { unlock(); return; }
    // The receipt only contains a task ID. Observe it even when the task list has not loaded it.
    const observer = taskPool(bridge, rootId).observe({
      taskId: acceptedTask.taskId, kind: 'install', state: 'queued', stage: 'queued', bytesDone: 0, revision: 0,
    }, ({ snapshot }) => { if (canRetryInstall(snapshot)) unlock(); });
    return observer.dispose;
  }, [acceptedTask, clearSubmission, enabled, retryableTaskListed, rootId]);
  useEffect(() => {
    setRequirementsCheck(undefined);
    if (!enabled || !versionId) return;
    const key = { versionId, refresh: requirementsRefresh };
    let active = true;
    void (async () => {
      try {
        const result = await window.oucl?.installRequirements({ mcVersionId: versionId });
        if (active) setRequirementsCheck(result?.ok ? { ...key, data: result.data } : { ...key, error: result?.error.messageKey ?? 'unavailable' });
      } catch { if (active) setRequirementsCheck({ ...key, error: 'unavailable' }); }
    })();
    return () => { active = false; };
  }, [enabled, versionId, requirementsRefresh]);
  useEffect(() => {
    setLoadedCatalog(undefined); setLoaderVersion('');
    if (!enabled || !window.oucl || !versionId || loader === 'vanilla' || !availableLoader || !loaderSupported || !javaSupported) return;
    let active = true;
    void window.oucl.loaderVersions({ minecraftVersion: versionId, loader }).then(result => {
      if (!active) return;
      if (result.ok) {
        setLoadedCatalog({ key: catalogKey, items: result.data.items });
        setLoaderVersion(preferredLoaderVersion(loader, versionId, result.data.items));
      } else setLoadedCatalog({ key: catalogKey, error: result.error.messageKey });
    }).catch(() => { if (active) setLoadedCatalog({ key: catalogKey, error: 'unavailable' }); });
    return () => { active = false; };
  }, [enabled, loader, availableLoader, loaderSupported, javaSupported, versionId, catalogKey]);
  async function install(): Promise<void> {
    if (!window.oucl || !rootId || !versionId || !canSubmit) return;
    setBusy(true); setError(undefined); const id = requestId.current ??= crypto.randomUUID();
    try {
      const result = loader === 'vanilla' ? await window.oucl.createInstance(id, { rootId, mcVersionId: versionId, displayName: displayName.trim(), isolation })
        : await window.oucl.createLoaderInstance(id, { rootId, minecraftVersion: versionId, loader, loaderVersion, displayName: displayName.trim(), isolation: 'on' });
      if (result.ok) void refreshGame();
      if (requestId.current !== id) return;
      if (!result.ok) {
        if (result.error.code === 'JAVA_INCOMPATIBLE') {
          setError('installJavaUnavailable');
          setRequirementsRefresh(value => value + 1);
        } else setError(result.error.messageKey);
        if (result.error.code !== 'TIMEOUT' && result.error.code !== 'UNAVAILABLE') requestId.current = undefined;
        return;
      }
      setAcceptedTask({ requestId: id, taskId: result.data.taskId });
    } catch { if (requestId.current === id) setError('unavailable'); } finally { setBusy(false); }
  }
  let loaderStatus: MessageKey | undefined;
  if (!availableLoader) loaderStatus = 'installLoaderUnavailable';
  else if (!loaderSupported) loaderStatus = 'loaderVersionUnsupported';
  else if (loader === 'vanilla') loaderStatus = javaSupported ? 'installVanillaCompatible' : undefined;
  else if (!javaSupported) loaderStatus = 'installLoaderAwaitingJava';
  else if (!catalog) loaderStatus = 'installLoaderChecking';
  else if ('error' in catalog) loaderStatus = 'installLoaderUnknown';
  else loaderStatus = loaderVersions.length ? 'installLoaderCompatible' : 'installLoaderEmpty';

  if (!enabled) return null;
  return <div className="installation-column"><section className="card install-confirm" aria-labelledby="install-title"><h2 id="install-title"><Icon name="downloads" /> {MESSAGES.installTitle}</h2>
    {!versionId ? <div className="empty-state"><span className="empty-glyph"><Icon name="cube" size={38} /></span><p>{MESSAGES.catalogDescription}</p></div> : <><div className="selected-version">{versionId}</div>
      {java ? <p role={javaSupported ? 'status' : 'alert'} className={javaSupported ? 'storage-note' : 'form-error'}>
        {installJavaDetail(java)}{!javaSupported && <> {MESSAGES.installJavaUnavailable}</>}
      </p> : requirements && 'error' in requirements ? <>
        <p role="alert" className="form-error">{MESSAGES.installJavaUnknown} {MESSAGES[requirements.error]}</p>
        <button type="button" disabled={busy} onClick={() => { setRequirementsRefresh(value => value + 1); }}>{MESSAGES.installJavaRetry}</button>
      </> : <p role="status">{MESSAGES.installJavaChecking}</p>}
      <label>{MESSAGES.uiLoader}<select value={loader} disabled={busy} onChange={event => { setLoader(event.target.value as typeof loader); setError(undefined); clearSubmission(); }}>
        <option value="vanilla">{MESSAGES.uiVanilla}</option>{!availableLoader && <option value={loader} disabled>{LOADER_NAMES[loader]} · {MESSAGES.unavailable}</option>}
        {loadersEnabled && loaderKinds.map(kind => <option key={kind} value={kind}>{LOADER_NAMES[kind]}</option>)}
      </select></label>
      {loader !== 'vanilla' && <label>{MESSAGES.loaderVersion}<select value={loaderVersions.length ? loaderVersion : ''} disabled={busy || loaderVersions.length === 0} onChange={event => { setLoaderVersion(event.target.value); setError(undefined); clearSubmission(); }}>
        <option value="" disabled>{MESSAGES.loaderChooseVersion}</option>
        {loaderVersions.map(item => <option key={item.loaderVersion} value={item.loaderVersion}>{item.loaderVersion}{item.stable ? ` · ${MESSAGES.loaderStable}` : ''}</option>)}
      </select></label>}
      {loaderStatus && <p className="storage-note" role="status">{MESSAGES[loaderStatus]}</p>}
      {catalog && 'error' in catalog && <p role="alert" className="form-error">{MESSAGES[catalog.error]}</p>}
      {knownIncompatible && (alternativeVersion !== versionId || alternativeLoader !== loader) && <button type="button" disabled={busy} onClick={() => {
        setLoader(alternativeLoader); setError(undefined); clearSubmission(); onSelectVersion(alternativeVersion);
      }}>{installAlternativeLabel(alternativeVersion, alternativeLoader === 'vanilla' ? MESSAGES.uiVanilla : LOADER_NAMES[alternativeLoader])}</button>}
      {target && <p className="storage-note loader-target">{MESSAGES.loaderTarget} Minecraft {target.minecraftVersion} · {target.loaderVersion} · Java {target.javaMajor}</p>}
      {catalog && loaderVersions.length === 0 && <button type="button" disabled={busy} onClick={() => { setLoaderRefresh(value => value + 1); }}>{MESSAGES.loaderRetryCatalog}</button>}
      <label>{MESSAGES.instanceName}<input value={displayName} disabled={busy} maxLength={80} onChange={event => { setDisplayName(event.target.value); clearSubmission(); }} /></label>
      <select aria-label={MESSAGES.isolationOn} value={loader === 'vanilla' ? isolation : 'on'} disabled={busy || loader !== 'vanilla'} onChange={event => { setIsolation(event.target.value as 'on' | 'off'); clearSubmission(); }}><option value="on">{MESSAGES.isolationOn}</option><option value="off">{MESSAGES.isolationOff}</option></select>
      {loaderVersions.length > 0 && <p className="storage-note">{MESSAGES.loaderUnverified}</p>}
      <p className="storage-note">{MESSAGES.installHint}</p>{!rootId && <div className="install-needs-root">
        <p>{MESSAGES.chooseRootFirst}</p><button className="secondary" onClick={() => { openPreferences('storage'); }}>
          <Icon name="folder" size={16} />{MESSAGES.chooseStorage}</button></div>}
      <button className="primary" disabled={!canSubmit} onClick={() => { void install(); }}>{busy ? MESSAGES.installAccepting : MESSAGES.installConfirm}</button>
    </>}{error && <p className="form-error" role="alert">{MESSAGES[error]}</p>}</section>
  </div>;
}
