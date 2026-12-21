import { useEffect, useId, useRef, useState } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { useLauncher } from './launcher-state.js';

const ACCOUNT_SETUP_EVENT = 'oucl:account-setup';

/** Opens account setup in the visible home panel. */
export function openAccountSetup(): void {
  window.dispatchEvent(new Event(ACCOUNT_SETUP_EVENT));
}

/** Account selection and creation share the real offline profile projection. */
export function AccountsPanel({ enabled, onManage }: { enabled: boolean; onManage?: () => void }) {
  const { accounts, accountId, selectAccount, refreshProfiles, profileError } = useLauncher();
  const selected = accounts.find(account => account.accountId === accountId);
  const [expanded, setExpanded] = useState(false); const [nickname, setNickname] = useState(''); const [gameName, setGameName] = useState('');
  const [saving, setSaving] = useState(false); const [error, setError] = useState<MessageKey>(); const request = useRef<string | undefined>(undefined);
  const accountPicker = useRef<HTMLSelectElement>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const formId = useId();
  const gameNameHintId = useId();
  const gameNameErrorId = useId();
  const displayName = nickname.trim();
  const validGameName = /^[A-Za-z0-9_]{3,16}$/.test(gameName);
  const showGameNameError = gameName.length > 0 && !validGameName;
  const canCreate = !saving && displayName.length > 0 && validGameName;

  useEffect(() => {
    function open(): void {
      const picker = accountPicker.current;
      if (!enabled || !picker || picker.closest('[hidden]')) return;
      if (accounts.length > 0) picker.focus();
      else if (nicknameInput.current) nicknameInput.current.focus();
      else setExpanded(true);
    }
    window.addEventListener(ACCOUNT_SETUP_EVENT, open);
    return () => { window.removeEventListener(ACCOUNT_SETUP_EVENT, open); };
  }, [enabled, accounts.length]);
  async function create(): Promise<void> {
    if (!window.oucl || !canCreate) return;
    setSaving(true); setError(undefined); request.current ??= crypto.randomUUID();
    try {
      const result = await window.oucl.createOfflineAccount(request.current, { displayName, gameName });
      if (result.ok) { await refreshProfiles(); selectAccount(result.data.account.accountId); request.current = undefined; setExpanded(false); setNickname(''); setGameName('');
        if (!accountPicker.current?.closest('[hidden]')) accountPicker.current?.focus();
      }
      else { setError(result.error.messageKey); if (result.error.code !== 'TIMEOUT') request.current = undefined; }
    } catch { setError('unavailable'); } finally { setSaving(false); }
  }
  return <div className="account-chooser"><label className="field-label">{W.chooseProfile}<select ref={accountPicker} disabled={!enabled} aria-label={W.chooseProfile} value={selected?.accountId ?? ''} onChange={e => { selectAccount(e.target.value || undefined); }}>
    {!selected && <option value="" disabled>{accounts.length ? MESSAGES.accountPlaceholder : MESSAGES.accountEmpty}</option>}
    {accounts.map(a => <option key={a.accountId} value={a.accountId} disabled={!a.ready}>{a.displayName} · {a.gameName || MESSAGES.uiMicrosoft}</option>)}
    </select></label><button ref={addButton} className="text-button" disabled={!enabled} aria-expanded={expanded} aria-controls={expanded ? formId : undefined} onClick={() => { setExpanded(!expanded); }}>{MESSAGES.uiAddAccount}</button>
    {accountId && !selected?.ready && <p role="status">{MESSAGES.selectedAccountUnavailable}</p>}
    {profileError && <p role="status">{MESSAGES.onlineAccountReadIncomplete}</p>}
    {onManage && <button className="text-button" onClick={onManage}>{MESSAGES.uiAccountCenter}</button>}
    {expanded && <form id={formId} className="account-form" onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !saving) {
        event.preventDefault(); setExpanded(false); addButton.current?.focus();
      }
    }} onSubmit={e => { e.preventDefault(); void create(); }}>
      <label>{MESSAGES.accountNickname}<input ref={nicknameInput} autoFocus maxLength={80} value={nickname} onChange={e => { setNickname(e.target.value); request.current = undefined; }} /></label>
      <label>{MESSAGES.accountGameName}
        <input maxLength={16} value={gameName} aria-invalid={showGameNameError}
          aria-describedby={showGameNameError ? `${gameNameHintId} ${gameNameErrorId}` : gameNameHintId}
          onChange={e => { setGameName(e.target.value); request.current = undefined; }} />
      </label>
      <p id={gameNameHintId} className="muted small">{MESSAGES.accountGameNameHint}</p>
      <div id={gameNameErrorId} className="form-error" role="status">{showGameNameError && MESSAGES.accountGameNameInvalid}</div>
      <p className="muted small">{MESSAGES.offlineNotice}</p>
      <button type="submit" disabled={!canCreate}>{saving ? MESSAGES.accountCreating : MESSAGES.accountCreate}</button>
    </form>}{error && <p className="form-error" role="alert">{MESSAGES[error]}</p>}
  </div>;
}
