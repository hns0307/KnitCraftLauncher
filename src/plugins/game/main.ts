import { randomUUID } from 'node:crypto';
import { GameProcessService } from '../../services/launch/process.js';
import { LaunchService, LaunchServiceError } from '../../services/launch/service.js';
import type { LaunchIdentityResolver } from '../../services/launch/service.js';
import { MicrosoftError } from '../../services/auth/microsoft-api.js';
import { SkinContractError } from '../../shared/contracts/skin.js';
import { GameAdapter } from '../../ipc/game-adapter.js';
import { handleGame } from '../../ipc/game.js';
import { GAME_CHANNELS } from '../../shared/contracts/game.js';
import { InstanceContractError } from '../../shared/contracts/instances.js';
import type { PluginContext } from '../../main/plugin-host.js';

function resolver(context: PluginContext): LaunchIdentityResolver {
  return async (accountId, signal) => {
    try {
      // A registry read failure for one provider does not disable the other providers.
      const microsoft = context.get('microsoft');
      const skin = context.get('skin');
      const microsoftEntry = microsoft && (await microsoft.list().catch(() => [])).some(item => item.accountId === accountId);
      if (microsoft && microsoftEntry) {
        const resolved = await microsoft.resolveLaunch(accountId, signal);
        if (!resolved) throw new LaunchServiceError('AUTH_REAUTH');
        const { epoch, ...identity } = resolved;
        return { identity: { ...identity, kind: 'microsoft' }, verify: async () => context.get('microsoft') === microsoft && epoch === await microsoft.epoch(accountId) };
      }
      if (skin) {
        const resolved = await skin.resolveLaunch(accountId, signal);
        if (resolved) {
          const { revision, ...identity } = resolved;
          return { identity: { ...identity, kind: 'yggdrasil' }, verify: async () => {
            if (context.get('skin') !== skin) return false;
            if (!await skin.verifyLaunchAgent(identity.agentPath)) throw new LaunchServiceError('AUTH_PROVIDER_UNAVAILABLE');
            return revision === await skin.accountRevision(accountId);
          } };
        }
      }
    } catch (error) {
      if (signal.aborted) throw new LaunchServiceError('CANCELLED');
      if (error instanceof LaunchServiceError) throw error;
      if (error instanceof MicrosoftError) {
        if (error.code === 'NO_LICENSE') throw new LaunchServiceError('AUTH_NO_LICENSE');
        if (error.code === 'NO_PROFILE') throw new LaunchServiceError('AUTH_NO_PROFILE');
        if (error.code === 'REAUTH' || error.code === 'ACCESS_DENIED') throw new LaunchServiceError('AUTH_REAUTH');
      }
      if (error instanceof SkinContractError && ['AUTH_EXPIRED', 'AUTH_FAILED'].includes(error.code)) throw new LaunchServiceError('AUTH_REAUTH');
      throw new LaunchServiceError('AUTH_PROVIDER_UNAVAILABLE');
    }
  };
}

export default async function activate(context: PluginContext): Promise<void> {
  const storage = context.require('storage');
  const processes = new GameProcessService();
  const launches = new LaunchService(storage, context.require('profiles'), context.require('installer'), processes, undefined,
    context.require('java'), resolver(context));
  context.onDispose(async () => { await launches.close(); });
  await launches.initialize();
  launches.onIdle(context.environment.onGamesIdle);
  context.provide('game', launches);
  context.provide('processes', processes);
  const adapter = new GameAdapter(launches, async () => {
    const root = await storage.readInstallation();
    if (!root) throw new InstanceContractError('ROOT_UNAVAILABLE');
    return root.data.rootId;
  });
  context.onOwnerRevoked(id => adapter.removeSender(id));
  context.registerTasks(['launch', 'stop'], adapter);
  for (const channel of GAME_CHANNELS) context.handle(channel, (event, input, trusted) => handleGame(channel, input, trusted(), randomUUID(),
    (selected, payload, requestId) => adapter.dispatcher(event.sender.id)(selected, payload, requestId)));
}
