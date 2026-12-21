import { useRef, useState } from 'react';
import { Icon } from './Icon.js';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import { useSettingsDraft } from './settings-draft.js';
import { RootSettings } from './RootSettings.js';
import { useLauncher } from './launcher-state.js';
import { DownloadSettings } from './DownloadSettings.js';
import type { ReactNode } from 'react';
import { MemoryControl } from './MemoryControl.js';

/** Saves real launch preferences and native Java selections with conflict recovery. */
export function SettingsPage({ enabled, rootsEnabled, downloadsEnabled, mirrorEnabled, groups }: { enabled: boolean; rootsEnabled: boolean; downloadsEnabled: boolean; mirrorEnabled?: boolean; groups?: ReactNode }) {
  const { settings, roots, refreshSettings } = useLauncher();
  const root = roots[0];
  const draft = useSettingsDraft(settings && { revision: settings.revision, value: { memoryMiB: settings.memoryMiB, isolationDefault: settings.isolationDefault } },
    { memoryMiB: 2048, isolationDefault: true }, (a, b) => a.memoryMiB === b.memoryMiB && a.isolationDefault === b.isolationDefault);
  const { memoryMiB: memory, isolationDefault: isolation } = draft.value;
  const [saving, setSaving] = useState(false); const [choosing, setChoosing] = useState(false); const [saved, setSaved] = useState(false);
  const [error, setError] = useState<MessageKey>(); const request = useRef<string | undefined>(undefined);
  async function save(): Promise<void> {
    if (!window.oucl || saving || draft.conflict || draft.revision === undefined) return; setSaving(true); setSaved(false); setError(undefined);
    try { const result = await window.oucl.updateSettings(crypto.randomUUID(), { expectedRevision: draft.revision, patch: { memoryMiB: memory, isolationDefault: isolation } });
      if (result.ok) { useLauncher.setState({ settings: result.data }); draft.reset(); setSaved(true); } else { setError(result.error.messageKey); if (['REVISION_CONFLICT', 'TIMEOUT'].includes(result.error.code)) await refreshSettings(); }
    } catch { setError('unavailable'); } finally { setSaving(false); }
  }
  async function choose(): Promise<void> {
    if (!window.oucl || choosing) return; setChoosing(true); setError(undefined); request.current ??= crypto.randomUUID();
    try { const result = await window.oucl.chooseJava(request.current); if (result.ok) { request.current = undefined; await refreshSettings(); } else { setError(result.error.messageKey); if (result.error.code !== 'TIMEOUT') request.current = undefined; } }
    catch { setError('unavailable'); } finally { setChoosing(false); }
  }
  const rootStatus = !root ? MESSAGES.chooseRootFirst : root.available ? MESSAGES.rootReady : MESSAGES.rootOffline;
  return <div className="settings-grid">
    {groups}
    <details className="settings-disclosure settings-storage" open={!root?.available}>
      <summary><Icon name="folder" /> {MESSAGES.storageTitle}<span className="muted small">{rootStatus}</span></summary>
      <RootSettings enabled={rootsEnabled} />
    </details>
    <details className="settings-disclosure settings-java" open={!root?.available && !settings?.javaId}>
      <summary><Icon name="java" /> {MESSAGES.javaTitle}
        <span data-java-ready={Boolean(settings?.javaId)} className="muted small">
          {settings?.javaId ? MESSAGES.javaConfigured : MESSAGES.javaNotConfigured}
        </span>
      </summary>
      <section className="panel">
        <p className="muted">{MESSAGES.uiJavaHint}</p>
        <button disabled={!enabled || choosing} onClick={() => { void choose(); }}>{choosing ? MESSAGES.javaChoosing : MESSAGES.javaChoose}</button>
      </section>
    </details>
    <section className="panel settings-launch" tabIndex={-1}>
      <div className="section-heading"><h2><Icon name="play" />{MESSAGES.uiLaunchSettings}</h2></div>
      <MemoryControl value={memory} disabled={!enabled || saving} onChange={value => { draft.change({ ...draft.value, memoryMiB: value }); setSaved(false); }} />
      <details className="advanced-settings"><summary>{MESSAGES.uiAdvancedLaunch}</summary>
      <label className="setting-row"><span><strong>{MESSAGES.uiDefaultIsolation}</strong><small>{MESSAGES.uiIsolationHint}</small></span><input type="checkbox" disabled={!enabled || saving} checked={isolation} onChange={e => { draft.change({ ...draft.value, isolationDefault: e.target.checked }); setSaved(false); }} /></label>
      </details><div className="save-row"><button disabled={!enabled || !settings || saving || draft.conflict || !Number.isSafeInteger(memory) || memory < 512 || memory > 65536} onClick={() => { void save(); }}>{saving ? MESSAGES.uiSaving : MESSAGES.uiSave}</button><span role="status" className="success">{saved ? MESSAGES.uiSaved : ''}</span></div>
      {draft.conflict && <div role="alert">{MESSAGES.settingsDraftConflict} <button onClick={draft.reset}>{MESSAGES.settingsReload}</button> <button onClick={draft.keep}>{MESSAGES.settingsKeep}</button></div>}
    </section>
    <DownloadSettings enabled={downloadsEnabled} mirrorEnabled={mirrorEnabled ?? true} />
    <details className="settings-disclosure settings-about">
      <summary><Icon name="monitor" /> {MESSAGES.uiAbout}</summary>
      <section className="panel"><p>{MESSAGES.uiVersion}</p><p className="muted">{MESSAGES.uiAboutDescription}</p>
        <p className="muted small">{MESSAGES.gameKeepAlive}</p></section>
    </details>
    {error && <p className="form-error" role="alert">{MESSAGES[error]}</p>}
  </div>;
}
