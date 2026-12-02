import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.microsoft',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['accounts.microsoft.v1'],
  services: ['microsoft'],
  dependencies: [{ id: 'oucl.profiles', major: 1 }],
});
