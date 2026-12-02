import { declarePlugin } from '../../shared/plugins/manifest.js';
import { PROFILE_CAPABILITIES, PROFILE_CHANNELS } from '../../shared/contracts/profiles.js';

export default declarePlugin({
  id: 'oucl.profiles',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [...PROFILE_CAPABILITIES, 'downloads.v1'],
  channels: [...PROFILE_CHANNELS],
  services: ['profiles', 'preferences'],
  dependencies: [{ id: 'oucl.storage', major: 1 }],
});
