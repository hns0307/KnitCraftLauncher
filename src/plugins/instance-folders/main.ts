import { shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { INSTANCE_FOLDER_CHANNEL, instanceFolderFailure, isInstanceFolderRequest } from '../../shared/contracts/instance-folders.js';
import { InstanceFolderError, InstanceFolderService } from '../../services/install/instance-folders.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default function activate(context: PluginContext): void {
  const folders = new InstanceFolderService(context.require('storage'));
  context.handle(INSTANCE_FOLDER_CHANNEL, async (_event, input, trusted) => {
    const trace = randomUUID();
    const id = isInstanceFolderRequest(input) ? input.requestId : trace;
    if (!trusted()) return instanceFolderFailure(id, 'INVALID_SENDER', trace);
    if (!isInstanceFolderRequest(input)) return instanceFolderFailure(id, 'INVALID_ARGUMENT', trace);
    try {
      const directory = await folders.resolve(input.payload.instanceId.toLowerCase(), input.payload.folder);
      if (!trusted()) return instanceFolderFailure(id, 'INVALID_SENDER', trace);
      if (await shell.openPath(directory)) return instanceFolderFailure(id, 'UNAVAILABLE', trace);
      return { contractVersion: 1, requestId: id, ok: true, data: { opened: true } };
    } catch (error) { return instanceFolderFailure(id, error instanceof InstanceFolderError ? error.code : 'UNAVAILABLE', trace); }
  });
}
