import { declarePlugin } from '../../shared/plugins/manifest.js';
import { LOADERS_CAPABILITY, LOADER_CHANNELS } from '../../shared/contracts/loaders.js';

export default declarePlugin({
  id: 'oucl.loaders',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [LOADERS_CAPABILITY],
  channels: [...LOADER_CHANNELS],
  dependencies: [{ id: 'oucl.installer', major: 1 }],
});
