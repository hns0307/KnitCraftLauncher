import { declarePlugin } from '../../shared/plugins/manifest.js';
import { DESKTOP_APPEARANCE_CHANNELS } from '../../shared/contracts/desktop.js';

export default declarePlugin({
  id: 'oucl.desktop',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['desktop.v1'],
  channels: [...DESKTOP_APPEARANCE_CHANNELS],
  dependencies: [{ id: 'oucl.storage', major: 1 }],
  services: ['desktop'],
  protected: true,
});
