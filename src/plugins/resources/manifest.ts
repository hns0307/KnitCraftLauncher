import { declarePlugin } from '../../shared/plugins/manifest.js';
import { RESOURCE_LIBRARY_CHANNELS } from '../../shared/contracts/resources.js';

export default declarePlugin({
  id: 'oucl.resources',
  version: '1.0.0',
  sdkVersion: 1,
  tasks: ['download'],
  capabilities: ['resources.v1'],
  channels: [...RESOURCE_LIBRARY_CHANNELS],
  services: ['resources'],
  dependencies: [{ id: 'oucl.storage', major: 1 }, { id: 'oucl.installer', major: 1 }],
});
