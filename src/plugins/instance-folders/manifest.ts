import { declarePlugin } from '../../shared/plugins/manifest.js';
import { INSTANCE_FOLDERS_CAPABILITY, INSTANCE_FOLDER_CHANNEL } from '../../shared/contracts/instance-folders.js';

export default declarePlugin({
  id: 'oucl.instance-folders',
  version: '1.0.0',
  sdkVersion: 1,
  capabilities: [INSTANCE_FOLDERS_CAPABILITY],
  channels: [INSTANCE_FOLDER_CHANNEL],
  dependencies: [{ id: 'oucl.storage', major: 1 }],
});
