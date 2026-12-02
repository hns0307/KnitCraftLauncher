import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Workbench } from '../../src/ui/App.js';
import { WorkbenchContext } from '../../src/ui/plugins/context.js';
import type { PluginContribution } from '../../src/ui/plugins/contracts.js';
import { DEFAULT_PLUGIN_APPEARANCE } from '../../src/shared/contracts/plugins.js';
import type { PluginAppearance } from '../../src/shared/contracts/plugins.js';
import { useLauncher } from '../../src/ui/launcher-state.js';

function Fault(): never { throw new Error('PLUGIN_FIXTURE_RENDER_ERROR'); }
const blank = () => null;
const official = () => <span data-official-home>Official home</span>;
const contributions: PluginContribution[] = [
  { plugin: 'oucl.workbench', id: 'oucl.workbench.default', kind: 'workbench', label: 'pluginDefault',
    header: ({ navigation }) => <header data-official-header>{navigation}</header>, sidebar: blank, footer: blank },
  { plugin: 'oucl.workbench', id: 'oucl.workbench.home', kind: 'page', route: 'home', label: 'uiHome', component: official },
  { plugin: 'oucl.fixture', id: 'oucl.fixture.shell', kind: 'workbench', label: 'pluginCampusTitle', header: Fault, sidebar: blank, footer: blank },
  { plugin: 'oucl.fixture', id: 'oucl.fixture.home', kind: 'replacement', route: 'home', label: 'pluginCampusHome', component: Fault },
];

function Fixture() {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [appearance, setAppearance] = useState<PluginAppearance>({
    ...DEFAULT_PLUGIN_APPEARANCE, workbench: 'oucl.fixture.shell', pages: { home: 'oucl.fixture.home' },
  });
  return <WorkbenchContext.Provider value={{
    status: 'connected', has: () => true, enabled: () => true, contributions, appearance, failed,
    fail: id => { setFailed(ids => new Set([...ids, id])); }, snapshot: undefined,
    async apply(action) {
      if (action.kind === 'restore') { setAppearance(DEFAULT_PLUGIN_APPEARANCE); setFailed(new Set()); }
      return undefined;
    },
    sessions: [], tool: '', skinDraft: undefined, openTool() {}, openSkin() {},
  }}><Workbench /></WorkbenchContext.Provider>;
}

async function until(condition: () => unknown): Promise<void> {
  const end = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() >= end) throw new Error('PLUGIN_FIXTURE_FALLBACK_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

export async function verifyPluginFallback(): Promise<void> {
  const node = document.getElementById('root');
  if (!node) throw new Error('PLUGIN_FIXTURE_ROOT_MISSING');
  const root = createRoot(node);
  const id = crypto.randomUUID();
  useLauncher.setState({ accountId: id, instanceId: id });
  try {
    root.render(<Fixture />);
    await until(() => document.querySelector('[data-official-header]') && document.querySelector('[data-official-home]')?.closest('[hidden]') === null);
    const game = useLauncher.getState();
    if (game.accountId !== id || game.instanceId !== id) throw new Error('FALLBACK_CHANGED_LAUNCH_SELECTION');
    const restore = document.querySelector<HTMLButtonElement>('[data-plugin-recovery]');
    if (!restore) throw new Error('PLUGIN_FIXTURE_RESTORE_MISSING');
    restore.click();
    await until(() => !document.querySelector('[data-plugin-recovery]'));
  } finally { root.unmount(); }
}
