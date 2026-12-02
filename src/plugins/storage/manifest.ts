import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.storage',
  version: '1.0.0',
  sdkVersion: 1,
  services: ['storage'],
  protected: true,
});
