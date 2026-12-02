import { OnlineToolsPanel } from '../../ui/OnlineToolsPanel.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function OnlineTools() { return <OnlineToolsPanel enabled />; }

export default [
  { kind: 'tab', id: 'tools', group: 'local', label: 'onlineToolsTitle', order: 10, requires: ['tools.isolated.v1'], component: OnlineTools },
] satisfies readonly Contribution[];
