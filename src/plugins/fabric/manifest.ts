import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.fabric',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['loaders.fabric.v1'],
  dependencies: [{ id: 'oucl.loaders', major: 1 }, { id: 'oucl.installer', major: 1 }],
});
