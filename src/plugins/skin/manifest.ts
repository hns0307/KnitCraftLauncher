import { declarePlugin } from '../../shared/plugins/manifest.js';
import { SKIN_CAPABILITY, SKIN_CHANNELS } from '../../shared/contracts/skin.js';

export default declarePlugin({
  id: 'oucl.skin',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [SKIN_CAPABILITY],
  channels: [...SKIN_CHANNELS],
  services: ['skin'],
  dependencies: [{ id: 'oucl.profiles', major: 1 }],
});
