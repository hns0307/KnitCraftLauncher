import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.workbench',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['workbench.v1'],
  protected: true,
});
