import { declarePlugin } from '../../shared/plugins/manifest.js';
import { ONLINE_TOOLS_CAPABILITY, ONLINE_TOOLS_CHANNELS } from '../../shared/contracts/online-tools.js';

export default declarePlugin({
  id: 'oucl.online-tools',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [ONLINE_TOOLS_CAPABILITY],
  channels: [...ONLINE_TOOLS_CHANNELS],
});
