import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.java-download',
  version: '1.0.0',
  sdkVersion: 1,
  dependencies: [{ id: 'oucl.java', major: 1 }],
  capabilities: ['java.download.v1'],
});
