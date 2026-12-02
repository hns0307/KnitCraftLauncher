import type { Contribution } from '../../ui/plugins/contracts.js';
import { OfficialHeader, OfficialSidebar, OfficialFooter } from '../../ui/WorkbenchChrome.js';
import { LauncherHome } from '../../ui/LauncherHome.js';
import { LauncherDownloads, LauncherSettings, LauncherTasks, LauncherTools } from '../../ui/LauncherPages.js';
import { PluginSettings } from '../../ui/plugins/PluginSettings.js';

export default [
  { kind: 'workbench', id: 'default', label: 'pluginDefault', header: OfficialHeader, sidebar: OfficialSidebar, footer: OfficialFooter },
  { kind: 'page', id: 'home', route: 'home', order: 0, label: 'uiHome', subtitle: 'uiHomeSubtitle', component: LauncherHome },
  { kind: 'page', id: 'downloads', route: 'downloads', order: 10, label: 'uiDownloads', subtitle: 'uiDownloadsSubtitle', component: LauncherDownloads },
  { kind: 'page', id: 'tools', route: 'tools', order: 30, label: 'uiToolbox', subtitle: 'toolboxHint', component: LauncherTools },
  { kind: 'page', id: 'settings', route: 'settings', order: 40, label: 'uiSettings', subtitle: 'uiSettingsSubtitle', component: LauncherSettings },
  { kind: 'page', id: 'tasks', route: 'tasks', label: 'taskCenterTitle', hidden: true, component: LauncherTasks },
  { kind: 'slot', id: 'settings-plugins', slot: 'settings.groups', order: 20, component: PluginSettings },
] satisfies readonly Contribution[];
