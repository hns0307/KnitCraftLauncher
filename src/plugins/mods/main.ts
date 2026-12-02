import { randomUUID } from 'node:crypto';
import { MOD_CHANNELS, ModContractError } from '../../shared/contracts/mods.js';
import { MAINTENANCE_PREVIEW_CHANNELS } from '../../shared/contracts/mod-maintenance-preview.js';
import { TARGET_CAPABILITY, TARGET_CHANNEL } from '../../shared/contracts/task-targets.js';
import { exactObject, UUID_PATTERN } from '../../shared/contracts/handshake.js';
import { InstanceContractError, instanceFailure } from '../../shared/contracts/instances.js';
import { handleMods, modDispatcher } from '../../ipc/mods.js';
import { handleMaintenancePreview } from '../../ipc/maintenance-preview.js';
import { ModTaskService } from '../../services/mods/tasks.js';
import { ModArchiveReader } from '../../services/workers/mod-archive-reader.js';
import { InstalledLanguageReader } from '../../services/mods/languages.js';
import { InstalledJavaFacts } from '../../services/mods/java-facts.js';
import { modInventoryContext } from '../../services/mods/context.js';
import { ModInventoryService } from '../../services/mods/inventory.js';
import { ModInspectionService } from '../../services/mods/inspection.js';
import { ModMaintenancePreviewService } from '../../services/mods/maintenance-preview.js';
import { MaintenancePreviewJobs } from '../../services/mods/maintenance-jobs.js';
import { ModrinthModClient } from '../../services/mods/modrinth.js';
import { ModLibraryReader } from '../../services/mods/library.js';
import { ModDependencyResolver } from '../../services/mods/resolver.js';
import { ModInstallPlanner } from '../../services/mods/planner.js';
import { ModInstallPreparation } from '../../services/mods/preparation.js';
import { ModTransactionService } from '../../services/mods/transaction.js';
import { ModInstallTaskService } from '../../services/mods/install-tasks.js';
import { ModPlanService } from '../../services/mods/plans.js';
import { TargetAdapter } from '../../ipc/task-targets.js';
import type { PluginContext } from '../../main/plugin-host.js';

export default async function activate(plugin: PluginContext): Promise<void> {
  const storage = plugin.require('storage');
  const { worker, transport } = plugin.environment;
  const scanner = new ModArchiveReader(worker('entry.cjs'));
  const context = modInventoryContext(storage, new InstalledLanguageReader(scanner), new InstalledJavaFacts(plugin.require('profiles')));
  const inventory = new ModInventoryService(context, scanner);
  const platform = new ModrinthModClient(transport);
  const inspections = new ModInspectionService(context, inventory, platform);
  const previews = new MaintenancePreviewJobs(new ModMaintenancePreviewService(async (instanceId, signal) => {
    const registered = await storage.readInstallation();
    if (!registered) throw new ModContractError('ROOT_UNAVAILABLE');
    return { rootId: registered.data.rootId, inventory: await context(instanceId, signal) };
  }, inspections));
  const checks = new ModTaskService(storage, inventory, inspections);
  const library = new ModLibraryReader(storage, scanner, platform);
  const planner = new ModInstallPlanner(library, inspections, context, new ModDependencyResolver(platform));
  const plans = new ModPlanService(storage, planner);
  const preparation = new ModInstallPreparation(storage, {
    planner, library, inspections, inventory, context, platform, transfer: plugin.require('installer'), scanner,
  });
  const installs = new ModInstallTaskService(storage, preparation, new ModTransactionService(storage, { context, inventory, scanner }));
  plugin.onDispose(() => checks.close());
  plugin.onDispose(() => installs.close());
  plugin.onDispose(() => plans.close());
  plugin.onDispose(() => previews.close());
  await checks.initialize();
  await installs.initialize();
  plugin.whileBusy(() => checks.hasLiveTasks() || installs.hasLiveTasks());
  plugin.registerTasks(['mod-check'], checks);
  plugin.registerTasks(['mod-install'], {
    get: (root, id) => installs.taskView(root, id),
    list: root => installs.list(root),
    async cancel(_root, id) {
      try { await installs.cancel(id); }
      catch (error) {
        const code = error instanceof ModContractError && (error.code === 'CANCEL_TOO_LATE' || error.code === 'NEEDS_RECOVERY')
          ? error.code : 'INVALID_TASK_STATE';
        throw new InstanceContractError(code);
      }
    },
  });
  for (const channel of MOD_CHANNELS) plugin.handle(channel, (_event, input, trusted) =>
    handleMods(channel, input, trusted(), randomUUID(), modDispatcher(checks, planner, plans, installs)), ['mods:list', 'mods:check', 'mods:confirm'].includes(channel));
  for (const channel of MAINTENANCE_PREVIEW_CHANNELS) plugin.handle(channel, (_event, input, trusted) =>
    handleMaintenancePreview(channel, input, trusted(), randomUUID(), previews));
  const targets = storage.supportsModTargets ? new TargetAdapter(storage, checks, installs, plugin.require('distributionHistory')) : undefined;
  if (targets) {
    plugin.onDispose(() => targets.close());
    plugin.onOwnerRevoked(id => targets.removeSender(id));
  } else plugin.withhold(TARGET_CAPABILITY);
  plugin.handle(TARGET_CHANNEL, (event, input, trusted) => {
    const trace = randomUUID();
    if (targets) return targets.handle(input, trusted(), event.sender.id, trace);
    const id = exactObject(input, ['contractVersion', 'requestId', 'payload']) && typeof input.requestId === 'string' && UUID_PATTERN.test(input.requestId) ? input.requestId : trace;
    return instanceFailure(id, trusted() ? 'UNAVAILABLE' : 'INVALID_SENDER', trace);
  });
}
