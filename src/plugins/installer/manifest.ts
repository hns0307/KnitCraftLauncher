import { INTEGRITY_CAPABILITY, INTEGRITY_CHANNEL } from '../../shared/contracts/instance-integrity.js';
import { declarePlugin } from '../../shared/plugins/manifest.js';
import { INSTANCE_CHANNELS, INSTANCES_CAPABILITY, TASKS_CAPABILITY, TASK_EVENT_CHANNEL } from '../../shared/contracts/instances.js';
import { INSTANCES_V2_LIST_CHANNEL, INSTANCES_V2_CAPABILITY } from '../../shared/contracts/instances-v2.js';

export default declarePlugin({
  id: 'oucl.installer',
  version: '1.1.0',
  sdkVersion: 1,
  capabilities: [INSTANCES_CAPABILITY, INSTANCES_V2_CAPABILITY, INTEGRITY_CAPABILITY, TASKS_CAPABILITY],
  channels: [...INSTANCE_CHANNELS, INSTANCES_V2_LIST_CHANNEL, INTEGRITY_CHANNEL],
  events: [TASK_EVENT_CHANNEL],
  services: ['installer', 'installerAdapter', 'loaderCatalog'],
  dependencies: [
    { id: 'oucl.storage', major: 1 },
    { id: 'oucl.profiles', major: 1 },
    { id: 'oucl.catalog', major: 1 },
    { id: 'oucl.artifacts', major: 1 },
    { id: 'oucl.java', major: 1 },
  ],
});
