import { declarePlugin } from '../../shared/plugins/manifest.js';
import { GAME_CHANNELS, GAME_CAPABILITIES } from '../../shared/contracts/game.js';

export default declarePlugin({
  id: 'oucl.game',
  version: '1.0.0',
  sdkVersion: 1,
  tasks: ['launch', 'stop'],
  capabilities: [...GAME_CAPABILITIES],
  channels: [...GAME_CHANNELS],
  services: ['game', 'processes'],
  dependencies: [
    { id: 'oucl.storage', major: 1 },
    { id: 'oucl.profiles', major: 1 },
    { id: 'oucl.installer', major: 1 },
    { id: 'oucl.java', major: 1 },
    { id: 'oucl.microsoft', major: 1, optional: true },
    { id: 'oucl.skin', major: 1, optional: true },
  ],
});
