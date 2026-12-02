import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.pack-import',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['packs.import.v1'],
  dependencies: [{ id: 'oucl.web', major: 1 }],
});
