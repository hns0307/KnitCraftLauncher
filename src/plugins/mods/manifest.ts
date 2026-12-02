import { declarePlugin } from '../../shared/plugins/manifest.js';
import { MODS_CAPABILITY, MOD_CHANNELS } from '../../shared/contracts/mods.js';
import { MAINTENANCE_PREVIEW_CAPABILITY, MAINTENANCE_PREVIEW_CHANNELS } from '../../shared/contracts/mod-maintenance-preview.js';
import { TARGET_CAPABILITY, TARGET_CHANNEL } from '../../shared/contracts/task-targets.js';

export default declarePlugin({
  id: 'oucl.mods',
  version: '1.0.0',
  sdkVersion: 1,
  tasks: ['mod-check', 'mod-install'],
  capabilities: [MODS_CAPABILITY, MAINTENANCE_PREVIEW_CAPABILITY, TARGET_CAPABILITY],
  channels: [...MOD_CHANNELS, ...MAINTENANCE_PREVIEW_CHANNELS, TARGET_CHANNEL],
  dependencies: [
    { id: 'oucl.storage', major: 1 },
    { id: 'oucl.profiles', major: 1 },
    { id: 'oucl.installer', major: 1 },
    { id: 'oucl.distribution-history', major: 1 },
  ],
});
