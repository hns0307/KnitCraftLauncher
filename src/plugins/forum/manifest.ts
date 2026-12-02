import { FORUM_DRAFT_CHANNELS } from '../../shared/contracts/desktop.js';
import { declarePlugin } from '../../shared/plugins/manifest.js';

export default declarePlugin({
  id: 'oucl.forum',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: ['forum.v1'],
  channels: FORUM_DRAFT_CHANNELS,
  dependencies: [{ id: 'oucl.desktop', major: 1 }],
});
