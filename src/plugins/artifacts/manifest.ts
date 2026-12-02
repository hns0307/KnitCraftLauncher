import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.artifacts',
  version: '1.0.0',
  sdkVersion: 1,
  services: ['artifacts'],
  dependencies: [{ id: 'oucl.storage', major: 1 }, { id: 'oucl.profiles', major: 1 }],
});
