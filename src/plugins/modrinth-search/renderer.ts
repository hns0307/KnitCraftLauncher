import { resourceView } from '../../ui/resource-view.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

export default [
  { kind: 'tab', group: 'downloads', id: 'mods', label: 'uiMods', order: 0, requires: ['resources.search.v1'], component: resourceView('mod') },
  { kind: 'tab', group: 'downloads', id: 'resourcepacks', label: 'uiResourcepacks', order: 10, requires: ['resources.search.v1'], component: resourceView('resourcepack') },
  { kind: 'tab', group: 'downloads', id: 'shaders', label: 'uiShaders', order: 20, requires: ['resources.search.v1'], component: resourceView('shader') },
] satisfies readonly Contribution[];
