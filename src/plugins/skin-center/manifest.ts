import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.skin-center',
  version: '1.0.0',
  sdkVersion: 1,
  dependencies: [{ id: 'oucl.skin', major: 1, optional: true }],
});
