import { createContext, useContext } from 'react';
import type { Capability } from '../../shared/plugins/manifest.js';
import type { PluginAction, PluginAppearance, PluginError, PluginSnapshot } from '../../shared/contracts/plugins.js';
import type { useGameSessions } from '../LaunchControls.js';
import type { PluginContribution } from './contracts.js';

export interface WorkbenchState {
  status: 'connecting' | 'connected' | 'disconnected';
  has(capability: Capability): boolean;
  enabled(id: string): boolean;
  contributions: readonly PluginContribution[];
  failed: ReadonlySet<string>;
  fail(id: string): void;
  appearance: PluginAppearance;
  snapshot: PluginSnapshot | undefined;
  apply(action: PluginAction): Promise<PluginError | undefined>;
  sessions: ReturnType<typeof useGameSessions>;
  tool: string;
  skinDraft: Uint8Array | undefined;
  openSkin(png?: Uint8Array): void;
  openTool(id: string): void;
}

export const WorkbenchContext = createContext<WorkbenchState | undefined>(undefined);

export function useWorkbench(): WorkbenchState {
  const context = useContext(WorkbenchContext);
  if (!context) throw new Error('WORKBENCH_CONTEXT_MISSING');
  return context;
}
