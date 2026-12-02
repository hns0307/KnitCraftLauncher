import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.quilt',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['loaders.quilt.v1'],
  dependencies: [{ id: 'oucl.loaders', major: 1 }, { id: 'oucl.installer', major: 1 }],
});
