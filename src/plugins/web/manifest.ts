import { declarePlugin } from '../../shared/plugins/manifest.js';
import { WEB_EXTENSIONS_CAPABILITY, WEB_EXTENSIONS_CHANNEL } from '../../shared/contracts/web-extensions.js';

export default declarePlugin({
  id: 'oucl.web',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [WEB_EXTENSIONS_CAPABILITY],
  channels: [WEB_EXTENSIONS_CHANNEL],
  dependencies: [
    { id: 'oucl.storage', major: 1 },
    { id: 'oucl.installer', major: 1 },
    { id: 'oucl.resources', major: 1, optional: true },
    { id: 'oucl.skin', major: 1, optional: true },
    { id: 'oucl.loaders', major: 1, optional: true },
  ],
});
