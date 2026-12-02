import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.java',
  version: '1.0.0',
  sdkVersion: 1,
  services: ['java'],
  dependencies: [{ id: 'oucl.profiles', major: 1 }, { id: 'oucl.artifacts', major: 1 }],
});
