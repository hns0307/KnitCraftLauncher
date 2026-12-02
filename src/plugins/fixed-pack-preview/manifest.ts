import { declarePlugin } from '../../shared/plugins/manifest.js';
import { PACK_CAPABILITY, PACK_CHANNEL } from '../../shared/contracts/packs.js';

export default declarePlugin({
  id: 'oucl.fixed-pack-preview',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [PACK_CAPABILITY],
  channels: [PACK_CHANNEL],
});
