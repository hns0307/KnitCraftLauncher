import { resourceView } from '../../ui/resource-view.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

export default [
  { kind: 'tab', group: 'downloads', id: 'library', label: 'uiLibrary', order: 30, requires: ['resources.v1'], component: resourceView('mod', true) },
] satisfies readonly Contribution[];
