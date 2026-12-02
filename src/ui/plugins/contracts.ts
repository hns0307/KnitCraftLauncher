import type { ComponentType, ReactNode } from 'react';
import type { Capability, PluginManifest } from '../../shared/plugins/manifest.js';
import type { MessageKey } from '../../shared/locales/messages.js';

export interface PageProps { active: boolean }
type Component = ComponentType;
type Item = { id: string; order?: number; requires?: readonly Capability[] };

export type PageContribution = Item & {
  kind: 'page'; route: string; label: MessageKey; subtitle?: MessageKey; hidden?: boolean; component: ComponentType<PageProps>;
};
export type Replacement = Item & { kind: 'replacement'; route: string; label: MessageKey; component: ComponentType<PageProps> };
export type SlotContribution = Item & {
  kind: 'slot'; slot: string; component: Component;
};
export type ToolContribution = Item & {
  kind: 'tab'; group: 'center' | 'local' | 'downloads'; label: MessageKey; persistent?: boolean; component: ComponentType<PageProps>;
};
export type Palette = Partial<Record<'green' | 'page' | 'surface' | 'ink', string>>;
export type ThemeContribution = Item & { kind: 'theme'; label: MessageKey; palette: Palette };
export interface HeaderProps { navigation: ReactNode }
export type WorkbenchContribution = Item & {
  kind: 'workbench'; label: MessageKey; layout?: string;
  header: ComponentType<HeaderProps>; sidebar: Component; footer: Component;
};
export type Contribution = PageContribution | Replacement | SlotContribution | ToolContribution | ThemeContribution | WorkbenchContribution;
export interface RendererPlugin {
  manifest: PluginManifest;
  entry: readonly Contribution[];
}
export type PluginContribution = Contribution & { plugin: string };
