import { declarePlugin } from '../../shared/plugins/manifest.js';
import { DISTRIBUTION_CAPABILITY, DISTRIBUTION_CHANNELS } from '../../shared/contracts/distribution-preview.js';

export default declarePlugin({
  id: 'oucl.distribution-preview',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [DISTRIBUTION_CAPABILITY],
  channels: [...DISTRIBUTION_CHANNELS],
  dependencies: [{ id: 'oucl.storage', major: 1 }, { id: 'oucl.distribution-history', major: 1 }],
});
