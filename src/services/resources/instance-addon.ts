import { ResourceContractError } from '../../shared/contracts/resources.js';
import type { ResourcePayloads } from '../../shared/contracts/resources.js';
import type { InstallerService } from '../install/installer.js';
import { hasCode } from '../storage/files.js';
import { AddonError, publishInstanceAddon } from '../install/instance-addon.js';
import type { AddonStorage } from '../install/instance-addon.js';
import type { StorageClient } from '../workers/storage-client.js';

/** Resolve the resource and target exclusively from the launcher's private records. */
export async function addLibraryAddon(storage: AddonStorage & Pick<StorageClient, 'readResources'>,
  installer: Pick<InstallerService, 'verifiedResourceFile'>, input: ResourcePayloads['resources:addToInstance'], authorize: () => boolean) {
  const library = await storage.readResources();
  const row = library?.data.items.find(item => item.taskId === input.taskId.toLowerCase());
  if (!library || !row?.downloaded || !row.object || (row.kind !== 'shader' && row.kind !== 'resourcepack')
    || !row.filename.toLowerCase().endsWith('.zip')) throw new ResourceContractError('INVALID_ARGUMENT');
  const instanceId = input.instanceId.toLowerCase();
  try {
    const source = await installer.verifiedResourceFile(library.data.rootId, row);
    await publishInstanceAddon(storage, { ...source, kind: row.kind, filename: row.filename }, instanceId, input.expectedRevision, authorize, library.data.rootId);
  } catch (error) {
    if (error instanceof AddonError) throw new ResourceContractError(error.code);
    if (hasCode(error, 'HASH_MISMATCH')) throw new ResourceContractError('HASH_MISMATCH');
    if (hasCode(error, 'NEEDS_RECOVERY')) throw new ResourceContractError('NEEDS_RECOVERY');
    throw error;
  }
  return { instanceId };
}
