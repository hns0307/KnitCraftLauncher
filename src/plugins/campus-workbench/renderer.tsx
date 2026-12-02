import { MESSAGES } from '../../shared/locales/messages.js';
import { OfficialSidebar, WorkbenchStatus } from '../../ui/WorkbenchChrome.js';
import { useLauncher } from '../../ui/launcher-state.js';
import type { Contribution, HeaderProps } from '../../ui/plugins/contracts.js';

function CampusHeader({ navigation }: HeaderProps) {
  const navigate = useLauncher(state => state.setPage);
  return <header className="topbar campus-topbar">
    <div className="campus-brand"><strong>OUCL</strong><span>{MESSAGES.pluginCampusTitle}</span></div>
    {navigation}
    <button className="secondary campus-tasks" onClick={() => { navigate('tasks'); }}>{MESSAGES.taskCenterTitle}</button>
    <WorkbenchStatus />
  </header>;
}

function CampusFooter() {
  return <footer className="page-footer"><span>OUCL</span><span>{MESSAGES.pluginCampusTitle}</span></footer>;
}

export default [
  { kind: 'theme', id: 'blue', label: 'pluginCampusTheme', palette: { green: '#166b68', page: '#edf3f8', surface: '#ffffff', ink: '#19344c' } },
  { kind: 'workbench', id: 'campus', label: 'pluginCampusTitle', layout: 'campus-workbench', header: CampusHeader, sidebar: OfficialSidebar, footer: CampusFooter },
] satisfies readonly Contribution[];
