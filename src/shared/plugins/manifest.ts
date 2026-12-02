import type { TaskSnapshot } from '../contracts/instances.js';

/** Versioned declarations for code bundled into the launcher by the build. */
export type Capability = `${string}.v${number}`;
export interface PluginDependency {
  id: string;
  major: number;
  optional?: boolean;
}

export interface PluginManifest {
  id: string;
  version: string;
  sdkVersion: number;
  dependencies?: readonly PluginDependency[];
  capabilities?: readonly Capability[];
  channels?: readonly string[];
  events?: readonly string[];
  services?: readonly string[];
  tasks?: readonly Exclude<TaskSnapshot['kind'], 'install'>[];
  /** Protected infrastructure remains available for recovery and access to user data. */
  protected?: boolean;
}

export interface EditionManifest {
  id: import('../product.js').EditionId;
  bundled: readonly string[];
  enabledByDefault: readonly string[];
  requiredCapabilities: readonly Capability[];
}

export function declarePlugin(manifest: PluginManifest): PluginManifest {
  return manifest;
}
