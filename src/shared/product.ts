export type EditionId = 'standard' | 'minimal' | 'campus';

export function isEditionId(value: unknown): value is EditionId {
  return value === 'standard' || value === 'minimal' || value === 'campus';
}

export function productFor(edition: EditionId) {
  const name = edition === 'campus' ? 'OUCL' : 'KnitCraftLauncher';
  return { edition, name, packageName: name.toLowerCase(), runtimeDirectory: `${name}.runtime`, gameDirectory: `${name}.games` };
}

declare const __KCL_EDITION__: EditionId | undefined;
export const PRODUCT = productFor(typeof __KCL_EDITION__ === 'undefined' ? 'standard' : __KCL_EDITION__);
