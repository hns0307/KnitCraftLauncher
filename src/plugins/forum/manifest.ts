import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.forum',
  version: '1.0.0',
  sdkVersion: 1,
  dependencies: [{ id: 'oucl.desktop', major: 1 }],
});
