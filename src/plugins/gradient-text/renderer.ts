import { Toolbox } from '../../ui/Toolbox.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

export default [
  { kind: 'tab', id: 'gradient', group: 'local', label: 'localToolsTitle', order: 0, component: Toolbox },
] satisfies readonly Contribution[];
