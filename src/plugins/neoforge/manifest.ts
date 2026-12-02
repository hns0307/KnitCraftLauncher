import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.neoforge',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['loaders.neoforge.v1'],
  dependencies: [{ id: 'oucl.loaders', major: 1 }, { id: 'oucl.installer', major: 1 }],
});
