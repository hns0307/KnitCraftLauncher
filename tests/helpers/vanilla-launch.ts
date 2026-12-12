import type { LaunchInput } from '../../src/core/launch/plan.js';
import { planGameLayout } from '../../src/core/path/layout.js';
import { resolveClientVersion } from '../../src/core/version/resolve.js';

export const id = '00000000-0000-4000-8000-000000000001';

/** Deterministic vanilla Java 17 input for planning only. */
export function vanillaLaunchInput(): LaunchInput {
  const version = resolveClientVersion('1.20.1', { '1.20.1': { id: '1.20.1', mainClass: 'net.minecraft.client.main.Main', javaVersion: { majorVersion: 17 },
    assets: '5', downloads: { client: { url: 'https://piston-data.mojang.com/client.jar', size: 1, sha1: 'a'.repeat(40) } },
    arguments: { jvm: ['-cp', '${classpath}', '-Djava.library.path=${natives_directory}', '-Dminecraft.launcher.brand=${launcher_name}'],
      game: ['--username', '${auth_player_name}', '--uuid', '${auth_uuid}', '--accessToken', '${auth_access_token}', '--gameDir', '${game_directory}', '--assetsDir', '${assets_root}'] } } },
  { os: 'windows', arch: 'x64', osVersion: '10.0', features: {} });
  const layout = planGameLayout({ dataDirectory: 'D:\\Game Folder', rootId: id, instanceId: id, mcVersionId: '1.20.1', directoryId: id, versionRecordId: id,
    jar: { directoryId: 'hidden-parent', versionRecordId: 'parent' }, isolation: { globalDefault: true, instance: 'on', pack: false } });
  return { version, layout, classpath: ['org/example/test/1/test-1.jar'], java: { javaId: id, major: 17, architecture: 'x64' },
    account: { gameName: 'Player One', uuid: id }, assets: { virtual: false }, memoryMiB: 2048, launcherVersion: '0.0.0' };
}
