import { declarePlugin } from '../../shared/plugins/manifest.js';
import { CATALOG_CAPABILITY, CATALOG_CHANNEL, INSTALL_REQUIREMENTS_CHANNEL } from '../../shared/contracts/catalog.js';

export default declarePlugin({
  id: 'oucl.catalog',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [CATALOG_CAPABILITY],
  channels: [CATALOG_CHANNEL, INSTALL_REQUIREMENTS_CHANNEL],
  services: ['catalog'],
  dependencies: [{ id: 'oucl.storage', major: 1 }],
});
