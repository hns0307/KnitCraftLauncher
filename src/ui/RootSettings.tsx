import { useEffect, useRef, useState } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import { useLauncher } from './launcher-state.js';

/** Presents the native-directory workflow using only the narrow preload API. */
export function RootSettings({ enabled }: { enabled: boolean }) {
  const { roots: items, refreshRoots, rootError } = useLauncher();
  const [action, setAction] = useState<'choose' | 'refresh'>();
  const busy = action !== undefined;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<MessageKey>();
  const retryId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    let active = true;
    void refreshRoots().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled, refreshRoots]);
  async function choose(): Promise<void> {
    const bridge = window.oucl; if (!bridge || busy) return;
    setAction('choose'); setError(undefined); retryId.current ??= crypto.randomUUID();
    try {
      const result = await bridge.chooseRoot(retryId.current);
      if (!result.ok) { setError(result.error.messageKey); if (result.error.code !== 'TIMEOUT') retryId.current = undefined; return; }
      retryId.current = undefined;
      await refreshRoots();
    } catch { setError('rootsUnavailable'); }
    finally { setAction(undefined); }
  }
  async function refresh(): Promise<void> {
    if (!window.oucl || busy) return; setAction('refresh');
    setError(undefined);
    try { await refreshRoots(); } finally { setAction(undefined); }
  }
  return <section className="root-settings card" aria-labelledby="storage-title">
    <div className="root-content"><h2 id="storage-title">{MESSAGES.storageTitle}</h2><p>{MESSAGES.storageDescription}</p>
      {!enabled ? <p role="status">{MESSAGES.rootsUnavailable}</p> : loading ? <p role="status">{MESSAGES.rootsLoading}</p>
        : items.length === 0 ? <button disabled={busy} onClick={() => { void choose(); }}>{busy ? MESSAGES.choosingStorage : MESSAGES.chooseStorage}</button>
          : items.map(item => <div className="registered-root" key={item.rootId}><strong>{item.label}</strong><span>{item.available ? MESSAGES.rootReady : MESSAGES.rootUnavailable}</span>
            {!item.available && <><button className="secondary" disabled={busy} onClick={() => { void refresh(); }}>{MESSAGES.refreshRoots}</button>
              <button disabled={busy} onClick={() => { void choose(); }}>{action === 'choose' ? MESSAGES.choosingStorage : MESSAGES.relocateStorage}</button>
              <p className="storage-note">{MESSAGES.relocateStorageHint}</p></>}</div>)}
      {(error || rootError) && <p className="form-error" role="alert">{MESSAGES[(error ?? rootError)!]}</p>}
    </div>
  </section>;
}
