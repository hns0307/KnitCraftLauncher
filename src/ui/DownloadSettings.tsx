import { useEffect, useState } from 'react';
import { Icon } from './Icon.js';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import { DEFAULT_DOWNLOAD_PREFERENCES, isDownloadPreferences } from '../shared/contracts/download-preferences.js';
import type { DownloadPreferences } from '../shared/contracts/download-preferences.js';
import { useSettingsDraft } from './settings-draft.js';
import { useLauncher } from './launcher-state.js';

/** Edits only fixed download options; concurrent launch-setting edits use the same CAS revision. */
export function DownloadSettings({ enabled, mirrorEnabled = true }: { enabled: boolean; mirrorEnabled?: boolean }) {
  const { settings, refreshSettings } = useLauncher();
  const [snapshot, setSnapshot] = useState<{ revision: number; value: DownloadPreferences }>();
  const draft = useSettingsDraft(snapshot, DEFAULT_DOWNLOAD_PREFERENCES, (a, b) => a.source === b.source
    && a.fileConcurrency === b.fileConcurrency && a.connectionsPerFile === b.connectionsPerFile);
  const { value: preferences, revision } = draft;
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false); const [error, setError] = useState<MessageKey>();
  useEffect(() => {
    let active = true;
    if (enabled && window.oucl) void window.oucl.getDownloadSettings().then(result => {
      if (!active) return;
      if (result.ok) { const { revision: next, ...data } = result.data; setSnapshot(old => old && old.revision > next ? old : { value: data, revision: next }); }
      else setError(result.error.messageKey);
    }).catch(() => { if (active) setError('unavailable'); });
    return () => { active = false; };
  }, [enabled, settings?.revision]);
  async function save(): Promise<void> {
    if (!window.oucl || busy || draft.conflict || revision === undefined || !isDownloadPreferences(preferences)) return;
    setBusy(true); setSaved(false); setError(undefined);
    try {
      const result = await window.oucl.updateDownloadSettings(crypto.randomUUID(), { expectedRevision: revision, preferences });
      if (result.ok) { const { revision: next, ...value } = result.data; setSnapshot({ revision: next, value }); draft.reset(); setSaved(true); }
      else { setError(result.error.messageKey); const actual = await window.oucl.getDownloadSettings();
        if (actual.ok) { const { revision: next, ...data } = actual.data; setSnapshot({ revision: next, value: data }); } }
      await refreshSettings();
    } catch { setError('unavailable'); } finally { setBusy(false); }
  }
  function update(patch: Partial<DownloadPreferences>): void { draft.change({ ...preferences, ...patch }); setSaved(false); }
  return <section className="panel settings-launch download-settings" tabIndex={-1}><h2><Icon name="downloads" /> {MESSAGES.downloadSettings}</h2>
    <label className="setting-row"><strong>{MESSAGES.downloadSource}</strong><select aria-label={MESSAGES.downloadSource} disabled={!enabled || busy}
      value={preferences.source} onChange={event => update({ source: event.target.value === 'bmclapi' ? 'bmclapi' : 'official' })}>
      <option value="official">{MESSAGES.downloadOfficial}</option><option value="bmclapi" disabled={!mirrorEnabled}>{MESSAGES.downloadMirror}</option></select></label>
    <p className="muted small">{MESSAGES.downloadAttribution}</p>
    <details className="advanced-settings"><summary>{MESSAGES.uiAdvancedDownloads}</summary>
    {(['fileConcurrency', 'connectionsPerFile'] as const).map(key => <label className="setting-row" key={key}>
      <strong>{key === 'fileConcurrency' ? MESSAGES.downloadFileConcurrency : MESSAGES.downloadConnections}</strong>
      <input aria-label={key === 'fileConcurrency' ? MESSAGES.downloadFileConcurrency : MESSAGES.downloadConnections} type="number" min={1} max={8} step={1}
        disabled={!enabled || busy} value={Number.isNaN(preferences[key]) ? '' : preferences[key]} onChange={event => update({ [key]: event.target.valueAsNumber })} /></label>)}
    <p className="muted small">{MESSAGES.downloadConcurrencyHint}</p><p className="muted small">{MESSAGES.downloadRangeHint}</p></details>
    <div className="save-row"><button disabled={!enabled || draft.conflict || revision === undefined || busy || !isDownloadPreferences(preferences)} onClick={() => { void save(); }}>{busy ? MESSAGES.uiSaving : MESSAGES.uiSave}</button>
      <span role="status" className="success">{saved ? MESSAGES.uiSaved : ''}</span></div>
    {draft.conflict && <div role="alert">{MESSAGES.settingsDraftConflict} <button onClick={draft.reset}>{MESSAGES.settingsReload}</button> <button onClick={draft.keep}>{MESSAGES.settingsKeep}</button></div>}
    {error && <p className="form-error" role="alert">{MESSAGES[error]}</p>}
  </section>;
}
