import type { Appearance } from '../shared/contracts/desktop.js';
import type { Palette } from './plugins/contracts.js';

type Swatch = Pick<Appearance, 'accent' | 'background' | 'surface' | 'ink'>;

/** These exact four tuples are already persisted by older releases. No settings migration. */
export const THEMES = [
  { id: 'forest', colors: { accent: '#50765a', background: '#f6f8f4', surface: '#ffffff', ink: '#293c30' } },
  { id: 'sky', colors: { accent: '#407da0', background: '#f1f6fa', surface: '#ffffff', ink: '#25384a' } },
  { id: 'night', colors: { accent: '#b3a0df', background: '#1d202a', surface: '#292d39', ink: '#edf0f7' } },
  { id: 'sand', colors: { accent: '#a47543', background: '#faf5ee', surface: '#fffdfa', ink: '#48382b' } },
] as const;
export type ThemeId = typeof THEMES[number]['id'];

export function themeId(colors: Swatch): ThemeId | 'custom' {
  return THEMES.find(theme => Object.entries(theme.colors).every(([key, value]) =>
    value === colors[key as keyof Swatch].toLowerCase()))?.id ?? 'custom';
}

function luminance(color: string): number {
  const linear = (start: number) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

/** Relative luminance ratio for six-digit sRGB colors from the desktop contract. */
export function contrast(a: string, b: string): number {
  const x = luminance(a); const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function readable(background: string, preferred: string): string {
  if (contrast(background, preferred) >= 4.5) return preferred;
  return contrast(background, '#ffffff') > contrast(background, '#000000') ? '#ffffff' : '#000000';
}

/** Preserve raw palette settings while deriving separate foregrounds for page, panels and buttons. */
export function themeVariables(colors: Swatch, palette?: Palette) {
  const { green, page, surface, ink } = {
    green: colors.accent, page: colors.background, surface: colors.surface, ink: colors.ink, ...palette,
  };
  const id = themeId({ accent: green, background: page, surface, ink });
  const face = readable(surface, ink);
  const heading = readable(page, ink);
  return {
    id, adjusted: face !== ink || heading !== ink,
    variables: {
      green, page, surface, ink: face, 'page-ink': heading, 'on-action': readable(green, '#ffffff'),
      'link-color': readable(surface, green), 'focus-color': readable(page, green),
      'control-scheme': luminance(surface) < 0.18 ? 'dark' : 'light',
    },
  };
}
