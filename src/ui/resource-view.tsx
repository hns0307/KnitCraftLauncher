import { ResourceBrowser } from './ResourceBrowser.js';
import { useLauncher } from './launcher-state.js';
import { useWorkbench } from './plugins/context.js';
import type { PageProps } from './plugins/contracts.js';

export function resourceView(kind: 'mod' | 'resourcepack' | 'shader', libraryOnly = false) {
  return function Browser({ active }: PageProps) {
    const state = useLauncher();
    const { has } = useWorkbench();
    const instance = state.instances.find(item => item.instanceId === state.instanceId);
    return <ResourceBrowser enabled={active} kind={kind} libraryOnly={libraryOnly}
      modPlansEnabled={has('mods.v1')} {...(instance ? { addonInstance: instance } : {})}
      {...(instance && state.instanceLoaders[instance.instanceId]?.kind !== 'vanilla' ? { instance } : {})} />;
  };
}
