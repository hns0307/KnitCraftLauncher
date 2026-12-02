import type { Capability } from '../../shared/plugins/manifest.js';
import type { PluginAppearance } from '../../shared/contracts/plugins.js';
import type { PluginContribution, RendererPlugin, WorkbenchContribution } from './contracts.js';

const OFFICIAL_WORKBENCH = 'oucl.workbench.default';

/** Compiles a stable contribution order before any user preference selects a replacement. */
export function activeContributions(
  plugins: readonly RendererPlugin[], enabled: ReadonlySet<string>, capabilities: ReadonlySet<Capability>,
): PluginContribution[] {
  const items: PluginContribution[] = [];
  const used = new Set<string>();
  for (const { manifest, entry } of plugins) {
    if (manifest.sdkVersion !== 1 || !enabled.has(manifest.id)) continue;
    for (const item of entry) {
      if (item.requires && !item.requires.every(capability => capabilities.has(capability))) continue;
      const id = manifest.id + '.' + item.id;
      if (used.has(id)) continue;
      used.add(id);
      items.push({ ...item, id, plugin: manifest.id });
    }
  }
  return items.sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.id.localeCompare(right.id, 'en'));
}

export function itemsOf<K extends PluginContribution['kind']>(items: readonly PluginContribution[], kind: K) {
  return items.filter((item): item is Extract<PluginContribution, { kind: K }> => item.kind === kind);
}

export function chooseWorkbench(
  contributions: readonly PluginContribution[], appearance: PluginAppearance, failed: ReadonlySet<string>,
): WorkbenchContribution {
  const workbenches = itemsOf(contributions, 'workbench');
  const official = workbenches.find(item => item.id === OFFICIAL_WORKBENCH);
  if (!official) throw new Error('OFFICIAL_WORKBENCH_MISSING');
  return workbenches.find(item => item.id === appearance.workbench && !failed.has(item.id)) ?? official;
}

export function pagesOf(contributions: readonly PluginContribution[]) {
  const pages = itemsOf(contributions, 'page');
  const official = new Set(pages.filter(page => page.plugin === 'oucl.workbench').map(page => page.route));
  const routes = new Set<string>();
  return pages.filter(page => {
    if (routes.has(page.route) || official.has(page.route) && page.plugin !== 'oucl.workbench') return false;
    routes.add(page.route);
    return true;
  });
}

export function choosePage(
  contributions: readonly PluginContribution[], route: string, appearance: PluginAppearance, failed: ReadonlySet<string>,
) {
  const original = pagesOf(contributions).find(item => item.route === route);
  const replacement = Object.hasOwn(appearance.pages, route)
    ? itemsOf(contributions, 'replacement').find(item => item.route === route && item.id === appearance.pages[route] && !failed.has(item.id))
    : undefined;
  return { original, replacement };
}
