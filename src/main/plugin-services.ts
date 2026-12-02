import type { DesktopService } from '../services/desktop/service.js';
import type { CatalogService } from '../services/catalog/service.js';
import type { StorageClient } from '../services/workers/storage-client.js';
import type { InstallerService } from '../services/install/installer.js';
import type { InstallerAdapter } from '../ipc/installer-adapter.js';
import type { InstallArtifacts } from '../services/install/artifacts.js';
import type { ProfileService } from '../services/launch/profiles.js';
import type { DownloadPreferences } from '../shared/contracts/download-preferences.js';
import type { JavaRuntimeService } from '../services/java/runtime.js';
import type { LaunchService } from '../services/launch/service.js';
import type { GameProcessService } from '../services/launch/process.js';
import type { LoaderMetadataClient } from '../services/loaders/metadata.js';
import type { MicrosoftAccounts } from '../services/auth/microsoft-accounts.js';
import type { SkinService } from '../services/skin/service.js';
import type { ResourceService } from '../services/resources/service.js';
import type { DistributionObservationOwner } from './distribution-observation.js';
import type { TaskProviders } from './task-providers.js';

export interface MainServices {
  storage: StorageClient;
  desktop: DesktopService;
  catalog: CatalogService;
  profiles: Pick<ProfileService, 'list' | 'registerJava'>;
  preferences: () => Readonly<DownloadPreferences>;
  java: Pick<JavaRuntimeService, 'ensure' | 'hasAutomaticWork'>;
  artifacts: InstallArtifacts;
  installer: InstallerService;
  installerAdapter: InstallerAdapter;
  loaderCatalog: Pick<LoaderMetadataClient, 'catalog'>;
  game: Pick<LaunchService, 'hasRunningGames' | 'close'>;
  processes: Pick<GameProcessService, 'listOwnedLanSessions' | 'getOwnedLanSession' | 'wait'>;
  microsoft: Pick<MicrosoftAccounts, 'configured' | 'list' | 'resolveLaunch' | 'epoch' | 'profile' | 'signIn' | 'cancelSignIn' | 'updateAccount' | 'signOut'>;
  skin: Pick<SkinService, 'listAccounts' | 'resolveLaunch' | 'verifyLaunchAgent' | 'accountRevision'>;
  resources: Pick<ResourceService, 'client' | 'download'>;
  distributionHistory: DistributionObservationOwner;
}

export interface PluginEnvironment {
  userData: string;
  metadata: string;
  worker(name: string): string;
  packaged(name: string): string;
  transport: typeof fetch;
  portableGameDirectory?: string;
  microsoftClientId?: string;
  tasks: TaskProviders;
  onGamesIdle(): void;
  hideBeforeDialog(id: number): Promise<void>;
  registerDialogGuard(guard: (id: number) => void | Promise<void>): () => void;
}
