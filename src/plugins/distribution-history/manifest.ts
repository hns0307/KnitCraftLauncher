import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.distribution-history',
  version: '1.0.0',
  sdkVersion: 1,
  tasks: ['distribution-install'],
  services: ['distributionHistory'],
  dependencies: [{ id: 'oucl.storage', major: 1 }],
  protected: true,
});
