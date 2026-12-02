import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.bmclapi',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['downloads.bmclapi.v1'],
});
