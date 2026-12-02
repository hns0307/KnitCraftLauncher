declare module 'oucl:plugins/main' {
  export const edition: import('../shared/plugins/manifest.js').EditionManifest;
  const plugins: import('../main/plugin-host.js').MainPlugin[];
  export default plugins;
}
declare module 'oucl:plugins/preload' {
  export const capabilities: readonly string[];
  const plugins: import('../ipc/plugin-bridges.js').PreloadPlugin[];
  export default plugins;
}
declare module 'oucl:plugins/renderer' {
  export const edition: import('../shared/plugins/manifest.js').EditionManifest;
  const plugins: import('../ui/plugins/contracts.js').RendererPlugin[];
  export default plugins;
}
