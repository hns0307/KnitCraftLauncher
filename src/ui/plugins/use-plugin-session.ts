import { useCallback, useEffect, useRef, useState } from 'react';
import type { Capability } from '../../shared/plugins/manifest.js';
import type { PluginAction, PluginError, PluginSnapshot } from '../../shared/contracts/plugins.js';
import { useConnection } from '../state.js';
import { useLauncher } from '../launcher-state.js';

/** Reads published capabilities and plugin settings without accepting stale replies after a switch. */
export function usePluginSession() {
  const { status, setStatus } = useConnection();
  const [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [snapshot, setSnapshot] = useState<PluginSnapshot>();
  const revision = useRef(0);
  const refresh = useCallback(async (updated?: PluginSnapshot): Promise<void> => {
    const request = ++revision.current;
    const bridge = window.oucl;
    if (!bridge) { setStatus('disconnected'); return; }
    const [handshake, plugins] = await Promise.all([
      bridge.handshake().catch(() => undefined),
      updated ? Promise.resolve(undefined) : bridge.plugins?.({ kind: 'list' }).catch(() => undefined),
    ]);
    if (request !== revision.current) return;
    if (handshake?.ok) {
      setCapabilities(handshake.data.capabilities as Capability[]);
      setStatus(handshake.data.capabilities.includes('instances.v1') ? 'connected' : 'disconnected');
    } else setStatus('disconnected');
    if (updated || plugins?.ok) setSnapshot(updated ?? (plugins?.ok ? plugins.data : undefined));
  }, [setStatus]);

  useEffect(() => {
    const focus = (): void => { void refresh(); };
    focus();
    window.addEventListener('focus', focus);
    return () => { revision.current++; window.removeEventListener('focus', focus); };
  }, [refresh]);

  const draining = snapshot?.plugins.some(plugin => plugin.state === 'draining') ?? false;
  useEffect(() => {
    if (!draining) return;
    const timer = setInterval(() => { void refresh(); }, 600);
    return () => { clearInterval(timer); };
  }, [draining, refresh]);

  const online = capabilities.includes('accounts.online.v1');
  const microsoft = capabilities.includes('accounts.microsoft.v1');
  const skin = capabilities.includes('skin.v1');
  const hasPluginHost = snapshot !== undefined;
  useEffect(() => {
    if (status !== 'connected') return;
    useLauncher.setState({ onlineAccountsAvailable: online, identityProviders: hasPluginHost ? { microsoft, yggdrasil: skin } : undefined });
    void useLauncher.getState().refreshProfiles();
  }, [status, online, microsoft, skin, hasPluginHost]);
  useEffect(() => {
    if (status === 'connected') void useLauncher.getState().refreshSettings();
  }, [status]);

  const apply = useCallback(async (action: PluginAction): Promise<PluginError | undefined> => {
    const bridge = window.oucl;
    if (!bridge?.plugins) return 'UNAVAILABLE';
    const reply = await bridge.plugins(action).catch(() => undefined);
    if (!reply?.ok) { await refresh(); return reply?.error ?? 'UNAVAILABLE'; }
    await refresh(reply.data);
    if (action.kind === 'enable' && useLauncher.getState().rootId && !useLauncher.getState().historyBrowsing) {
      void useLauncher.getState().refreshGame();
    }
  }, [refresh]);

  return { status, capabilities, snapshot, apply };
}
