import { declarePlugin } from '../../shared/plugins/manifest.js';
import { RESOURCE_SEARCH_CHANNELS } from '../../shared/contracts/resources.js';

export default declarePlugin({
  id: 'oucl.modrinth-search',
  version: '1.0.0',
  sdkVersion: 1,
  dependencies: [{ id: 'oucl.resources', major: 1 }],
  capabilities: ['resources.search.v1'],
  channels: RESOURCE_SEARCH_CHANNELS,
});
