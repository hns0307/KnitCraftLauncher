import { useState } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { firstRunStatus } from './first-run.js';
import type { FirstRunInput, FirstRunStatus } from './first-run.js';
import { Icon } from './Icon.js';
import type { IconName } from './Icon.js';

interface FirstRunGuideProps extends FirstRunInput {
  enabled: boolean;
  installEnabled: boolean;
  error: MessageKey | undefined;
  onOpenSettings(group: 'storage' | 'java'): void;
  onOpenAccounts(): void;
  onOpenInstall(): void;
  onRetry(): Promise<void>;
}

const GAME_STEP_MESSAGES: Record<FirstRunStatus['game'], MessageKey> = {
  checking: 'instancesPartial', install: 'firstRunGameMissing', installing: 'stateInstalling',
  select: 'selectedInstanceUnavailable', ready: 'firstRunGameReady',
};

function Step({ done, icon, title, info, disabled, label, onClick }: {
  done: boolean; icon: IconName; title: string; info: string; disabled: boolean; label?: string; onClick?: () => void;
}) {
  return <li data-done={done}>
    <span className="step-icon"><Icon name={done ? 'check' : icon} /></span>
    <div><strong>{title}</strong><small>{info}</small></div>
    {onClick && <button className="text-button" disabled={disabled} onClick={onClick}>{label}<Icon name="arrow" size={14} /></button>}
  </li>;
}

/** Session-only, optional preparation guide. Existing controls own every persistent choice. */
export function FirstRunGuide({ enabled, installEnabled, error, onOpenSettings, onOpenAccounts, onOpenInstall, onRetry, ...input }: FirstRunGuideProps) {
  const status = firstRunStatus(input);
  const [dismissed, setDismissed] = useState(false);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const expanded = opened || (!dismissed && !status.canContinue);
  async function retry(): Promise<void> {
    if (!enabled || busy) return;
    setBusy(true); setFailed(false);
    try { await onRetry(); } catch { setFailed(true); } finally { setBusy(false); }
  }
  function close(): void { setDismissed(true); setOpened(false); }
  if (!expanded) return <button className="text-button first-run-reopen" onClick={() => { setOpened(true); }}>
    <Icon name="tasks" size={16} />{MESSAGES.firstRunReopen}</button>;
  return <section className="panel first-run-guide" aria-labelledby="first-run-title">
    <div className="section-heading">
      <h2 id="first-run-title"><Icon name="tasks" />{MESSAGES.firstRunTitle}</h2>
      <button className="text-button" title={MESSAGES.firstRunHint} onClick={close}>{MESSAGES.firstRunSkip}</button>
    </div>
    {!status.loaded ? !error && <p role="status">{MESSAGES.firstRunLoading}</p> : <ol className="first-run-steps">
      <Step title={W.storage} icon="folder" done={status.rootSelected} disabled={!enabled || busy}
        info={status.rootSelected ? MESSAGES.firstRunRootSelected : MESSAGES.firstRunRootMissing}
        label={MESSAGES.firstRunOpenSettings} onClick={() => { onOpenSettings('storage'); }} />
      <Step title={W.account} icon="user" done={status.accountSelected} disabled={!enabled || busy}
        info={status.accountSelected ? MESSAGES.firstRunAccountSelected : MESSAGES.firstRunAccountMissing}
        label={input.accounts.length === 0 ? MESSAGES.firstRunCreateAccount : MESSAGES.firstRunOpenAccounts} onClick={onOpenAccounts} />
      <Step title={W.java} icon="java" done={status.javaRegistered} disabled={!enabled || busy}
        info={status.javaRegistered ? MESSAGES.firstRunJavaRegistered : MESSAGES.firstRunJavaAutomatic}
        label={MESSAGES.firstRunOpenSettings} onClick={() => { onOpenSettings('java'); }} />
      {status.rootSelected && status.accountSelected && <Step title={W.instance} icon="cube" done={status.game === 'ready'}
        info={MESSAGES[GAME_STEP_MESSAGES[status.game]]} disabled={!installEnabled || busy}
        {...(status.game === 'install' ? { label: MESSAGES.uiInstallMinecraft, onClick: onOpenInstall } : {})} />}
    </ol>}
    <div className="save-row"><button className="secondary" disabled={!enabled || busy} onClick={() => { void retry(); }}>
      <Icon name="refresh" size={14} />{busy ? MESSAGES.connecting : MESSAGES.firstRunRetry}</button>
      {status.canContinue && <button onClick={close}>{MESSAGES.firstRunContinue}</button>}</div>
    {(failed || error) && <p className="form-error" role="alert">{MESSAGES[error ?? 'unavailable']}</p>}
  </section>;
}
