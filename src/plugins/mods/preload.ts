import type { PreloadTransport } from '../../ipc/plugin-bridges.js';
import { createModsBridge } from '../../ipc/preload-mods.js';
import { createMaintenancePreviewBridge } from '../../ipc/preload-maintenance-preview.js';
import { createTargetBridge } from '../../ipc/preload-task-targets.js';

export default function createBridge(ipc: PreloadTransport) {
  return { ...createModsBridge(ipc), ...createMaintenancePreviewBridge(ipc), ...createTargetBridge(ipc) };
}
