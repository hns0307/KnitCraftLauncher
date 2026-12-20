import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { LauncherBridge } from '../../src/shared/contracts/handshake.js';
import type { SessionSnapshot } from '../../src/shared/contracts/game.js';
import { useGameSessions } from '../../src/ui/LaunchControls.js';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Real React commits and timer ticks, with new objects on every simulated IPC read. */
export async function verifySessionRenders() {
  const mount = document.getElementById('root')!;
  const root = createRoot(mount);
  const rootId = crypto.randomUUID();
  const otherRoot = crypto.randomUUID();
  const running: SessionSnapshot = { sessionId: crypto.randomUUID(), instanceId: crypto.randomUUID(),
    state: 'running', startedAt: new Date().toISOString(), revision: 1 };
  let list: SessionSnapshot[] = [running];
  let reads = 0;
  let commits = 0;
  let failNext = false;
  let release: (() => void) | undefined;
  let pending = false;
  const bridge = {
    listSessions: async () => {
      reads++;
      const items = structuredClone(list);
      if (failNext) { failNext = false; throw new Error('observation failure'); }
      if (pending) {
        pending = false;
        await new Promise<void>(resolve => { release = resolve; });
      }
      return { contractVersion: 1, ok: true, data: { items }, requestId: crypto.randomUUID() };
    },
  } satisfies Partial<LauncherBridge>;
  Object.defineProperty(window, 'oucl', { value: bridge });
  function Observer({ id }: { id: string }) {
    const items = useGameSessions(true, id);
    useLayoutEffect(() => { commits++; });
    return <output>{JSON.stringify(items)}</output>;
  }
  async function until(test: () => boolean, message: string) {
    const end = Date.now() + 6000;
    while (!test()) {
      if (Date.now() >= end) throw new Error(message);
      await delay(20);
    }
  }
  const visible = () => mount.textContent === JSON.stringify(list);
  const unchanged = async (ticks: number) => {
    const before = commits;
    const target = reads + ticks;
    await until(() => reads >= target, 'polling stopped');
    await delay(80);
    if (!visible() || commits !== before) throw new Error(`${ticks} identical polls produced ${commits - before} extra commits`);
  };
  try {
    root.render(<Observer id={rootId} />);
    await until(visible, 'initial session not shown');
    await unchanged(4);
    failNext = true;
    await until(() => !failNext, 'failed read not observed');
    if (!visible()) throw new Error('a failed read cleared the live session');
    list = [{ ...running, state: 'exited', revision: 2, exitCode: 0 }];
    await until(visible, 'exit not reflected');
    list = [{ ...list[0]!, exitCode: 1 }];
    await until(visible, 'updated exit detail not reflected');
    pending = true;
    await until(() => !!release, 'no pending read');
    list = [];
    const beforeSwitch = reads;
    root.render(<Observer id={otherRoot} />);
    await until(() => reads > beforeSwitch && visible(), 'old root visible');
    await delay(80);
    release?.();
    await unchanged(2);
  } finally { root.unmount(); }
}
