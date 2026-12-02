import type { PreloadTransport } from '../../ipc/plugin-bridges.js';
import { createInstanceBridge } from '../../ipc/preload-instances.js';
import { createInstancesV2Bridge } from '../../ipc/preload-instances-v2.js';

export default function createBridge(ipc: PreloadTransport) {
  return { ...createInstanceBridge(ipc), ...createInstancesV2Bridge(ipc) };
}
