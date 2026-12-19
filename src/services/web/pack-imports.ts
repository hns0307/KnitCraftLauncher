import { randomUUID } from 'node:crypto';
import type { InstallerService } from '../install/installer.js';
import type { StorageClient } from '../workers/storage-client.js';
import { prepareMrpackImport } from '../packs/mrpack-import.js';
import { WebError } from './errors.js';
import type { WebImportOptions } from './imports.js';

/** Binds imports to the installed game library and its current plugin capabilities. */
export function webPackImports(storage: Pick<StorageClient, 'readInstallation'>,
  installer: Pick<InstallerService, 'createFromPack' | 'transferResource' | 'task'>,
  transport: typeof fetch, isEnabled: (id: string) => boolean): Pick<WebImportOptions, 'canImportPack' | 'installPack'> {
  return {
    canImportPack: () => isEnabled('oucl.pack-import'),
    installPack: async (source, displayName, authorize, previousTaskId) => {
      const destination = await storage.readInstallation();
      if (!destination) throw new WebError('INSTANCE_CHANGED');
      const requirePermission = () => {
        if (!authorize()) throw new WebError('INVALID_SENDER');
        if (!isEnabled('oucl.pack-import')) throw new WebError('UNSUPPORTED_IMPORT');
      };
      requirePermission();
      // Keep the original task lookup and admission guard bound to one registration.
      if (previousTaskId) {
        const { rootId } = destination.data;
        const { task, instance } = await installer.task(rootId, previousTaskId);
        const state = task.execution.state;
        if ((state !== 'cancelled' && state !== 'failed') || task.kind !== 'install' || task.ownerId !== rootId
          || task.taskId !== previousTaskId || instance?.taskId !== previousTaskId || instance.rootId !== rootId
          || instance.isolation !== 'on' || instance.state !== state) throw new WebError('REQUEST_CONFLICT');
        requirePermission();
      }
      const pack = await prepareMrpackImport(source, {
        dataDirectory: destination.data.dataDirectory, transferResource: installer.transferResource.bind(installer), transport,
      });
      const beforeAccept = (current: Awaited<ReturnType<typeof storage.readInstallation>>): undefined => {
        requirePermission();
        if (!current || current.revision !== destination.revision || current.data.rootId !== destination.data.rootId
          || current.data.dataDirectory !== destination.data.dataDirectory) throw new WebError('INSTANCE_CHANGED');
        if (pack.loader && !isEnabled('oucl.' + pack.loader.kind)) throw new WebError('UNSUPPORTED_IMPORT');
      };
      beforeAccept(await storage.readInstallation());
      return installer.createFromPack(randomUUID(), {
        rootId: destination.data.rootId, mcVersionId: pack.mcVersionId, displayName, isolation: 'on',
        ...(pack.loader ? { loader: pack.loader } : {}),
      }, pack, beforeAccept);
    },
  };
}
