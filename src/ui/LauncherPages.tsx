import { useEffect, useState } from 'react';
import { Icon } from './Icon.js';
import { openPreferences } from './workspace-navigation.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { MESSAGES } from '../shared/locales/messages.js';
import type { LoaderKind } from '../shared/contracts/loaders.js';
import { useLauncher } from './launcher-state.js';
import { VersionCatalog } from './VersionCatalog.js';
import { InstallPanel } from './InstallPanel.js';
import { TaskCenter } from './TaskCenter.js';
import { SettingsPage } from './SettingsPage.js';
import { useWorkbench } from './plugins/context.js';
import type { PageProps } from './plugins/contracts.js';
import { itemsOf } from './plugins/registry.js';
import { PluginBoundary, PluginSlot } from './plugins/regions.js';

const loaderKinds: readonly LoaderKind[] = ['fabric', 'quilt', 'forge', 'neoforge'];

/** The vanilla form stays mounted as the owner navigates or changes workbench. */
export function LauncherDownloads({ active }: PageProps) {
  const { has, contributions, failed, fail, openTool } = useWorkbench();
  const web = itemsOf(contributions, 'tab').find(item => item.group === 'center' && item.label === 'uiWebCenter' && !failed.has(item.id));
  const downloadTabs = itemsOf(contributions, 'tab').filter(item => item.group === 'downloads' && !failed.has(item.id));
  const rootId = useLauncher(state => state.rootId);
  const [tab, setTab] = useState('minecraft');
  const [versionId, setVersionId] = useState<string>();
  const current = downloadTabs.some(item => item.id === tab) ? tab : 'minecraft';
  useEffect(() => {
    const reset = (): void => { setTab('minecraft'); };
    window.addEventListener('oucl:vanilla-downloads', reset);
    return () => { window.removeEventListener('oucl:vanilla-downloads', reset); };
  }, []);
  return <>
    <div className="tabs download-tabs" role="group" aria-label={MESSAGES.uiDownloads}>
      <button aria-pressed={current === 'minecraft'} onClick={() => { setTab('minecraft'); }}><Icon name="cube" size={16} />Minecraft</button>
      {downloadTabs.map(item => <button key={item.id} aria-pressed={current === item.id}
        onClick={() => { setTab(item.id); }}><Icon name={item.label === 'uiLibrary' ? 'folder' : 'layers'} size={16} />{MESSAGES[item.label]}</button>)}
    </div>
    <div hidden={current !== 'minecraft'}>
      <div className="download-note"><span className="source-badge">Mojang</span><p>{MESSAGES.uiVanillaDownloadHint}</p>
        {web && <button className="secondary web-import" onClick={() => { openTool(web.id); }}>
          <Icon name="globe" size={16} />{W.webImport}<Icon name="arrow" size={14} /></button>}
      </div>
      {!has('catalog.v1') && <p className="panel" role="status">{W.missingCatalog}</p>}
      <div className="install-layout">
        <VersionCatalog enabled={has('catalog.v1')} selected={versionId} onSelect={setVersionId} />
        <InstallPanel enabled={has('instances.v1')} loadersEnabled={has('loaders.v1')} rootId={rootId} versionId={versionId} onSelectVersion={setVersionId}
          loaderKinds={loaderKinds.filter(kind => has(`loaders.${kind}.v1`) || !window.oucl?.plugins && has('loaders.v1'))} />
      </div>
      <PluginSlot name="downloads.minecraft" />
    </div>
    {downloadTabs.map(item => {
      const Tab = item.component;
      return <div key={item.id} hidden={current !== item.id}>
        <PluginBoundary id={item.id} fail={fail}><Tab active={active && current === item.id} /></PluginBoundary>
      </div>;
    })}
  </>;
}

export function LauncherTasks({ active }: PageProps) {
  const { has } = useWorkbench();
  const rootId = useLauncher(state => state.rootId);
  const page = useLauncher(state => state.page);
  if (active && page === 'tasks' && !rootId) return <section className="panel task-placeholder empty-state">
    <Icon name="tasks" size={36} /><h2>{W.tasks}</h2><p>{W.taskRootHint}</p>
    <button onClick={() => { openPreferences('storage'); }}><Icon name="folder" />{MESSAGES.chooseStorage}</button>
  </section>;
  return active ? <TaskCenter key={rootId ?? 'no-root'} focusOnEntry={page === 'tasks'} distributionExecutionEnabled={has('distribution.execute.v1')}
    resourcesEnabled={has('resources.v1')} modsEnabled={has('mods.v1')} /> : null;
}

export function LauncherSettings() {
  const { has } = useWorkbench();
  return <SettingsPage enabled={has('settings.v1')} rootsEnabled={has('roots.v1')} downloadsEnabled={has('downloads.v1')}
    mirrorEnabled={!window.oucl?.plugins || has('downloads.bmclapi.v1')} groups={<PluginSlot name="settings.groups" />} />;
}

function LocalTools({ active }: PageProps) {
  const { contributions, failed, fail } = useWorkbench();
  const items = itemsOf(contributions, 'tab').filter(item => item.group === 'local' && !failed.has(item.id));
  const [selected, select] = useState<string>();
  const id = items.some(item => item.id === selected) ? selected : items[0]?.id;
  return <>
    <div className="tabs tools-tabs" role="group" aria-label={MESSAGES.localToolsTitle}>{items.map(item => <button key={item.id} aria-pressed={item.id === id}
      onClick={() => { select(item.id); }}>{MESSAGES[item.label]}</button>)}</div>
    {items.filter(item => item.id === id && active).map(item => {
      const Tool = item.component;
      return <PluginBoundary key={item.id} id={item.id} fail={fail}><Tool active /></PluginBoundary>;
    })}
  </>;
}

const local = { id: 'workspace', label: 'uiToolbox', component: LocalTools, persistent: false } as const;

export function LauncherTools({ active }: PageProps) {
  const { contributions, failed, fail, tool, openTool } = useWorkbench();
  const tabs = itemsOf(contributions, 'tab').filter(item => !failed.has(item.id));
  const centers = tabs.filter(item => item.group === 'center');
  const entries = tabs.some(item => item.group === 'local') ? [local, ...centers] : centers;
  const current = entries.some(item => item.id === tool) ? tool : entries[0]?.id;
  return <>
    {active && <nav className="tabs feature-center-tabs" aria-label={MESSAGES.uiToolbox}>
      {entries.map(item => <button type="button" key={item.id} aria-pressed={current === item.id}
        onClick={() => { openTool(item.id); }}>
        <Icon name={item.label === 'uiSkinCenter' ? 'palette' : item.label === 'uiWebCenter' ? 'globe' : item.label === 'uiAccountCenter' ? 'user' : 'tools'} size={16} />
        {MESSAGES[item.label]}</button>)}
    </nav>}
    {entries.map(item => {
      const shown = active && current === item.id;
      if (!shown && !item.persistent) return null;
      const Tool = item.component;
      return <div key={item.id} hidden={!shown}><PluginBoundary id={item.id} fail={fail}><Tool active={shown} /></PluginBoundary></div>;
    })}
  </>;
}
