import { declarePlugin } from '../../shared/plugins/manifest.js';
import { MULTIPLAYER_CAPABILITY, MULTIPLAYER_CHANNEL } from '../../shared/contracts/multiplayer.js';

export default declarePlugin({
  id: 'oucl.multiplayer',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [MULTIPLAYER_CAPABILITY],
  channels: [MULTIPLAYER_CHANNEL],
  dependencies: [{ id: 'oucl.game', major: 1 }],
});
