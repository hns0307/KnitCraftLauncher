import { declarePlugin } from '../../shared/plugins/manifest.js';
import { ROOTS_CAPABILITY, ROOTS_LIST_CHANNEL, ROOTS_CHOOSE_CHANNEL } from '../../shared/contracts/roots.js';

export default declarePlugin({
  id: 'oucl.roots',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [ROOTS_CAPABILITY],
  channels: [ROOTS_LIST_CHANNEL, ROOTS_CHOOSE_CHANNEL],
  dependencies: [{ id: 'oucl.storage', major: 1 }, { id: 'oucl.artifacts', major: 1, optional: true }],
});
