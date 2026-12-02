import { build } from 'esbuild';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'src/plugins');
const clubRoot = path.join(root, '.oucl-plugins');
const requestPrefix = 'oucl:plugins/';
const virtualPrefix = '\0' + requestPrefix;
const phases = ['main', 'preload', 'renderer'];

async function readPlugins(pluginRoot) {
  const entries = await readdir(pluginRoot, { withFileTypes: true });
  return (await Promise.all(entries.filter(entry => entry.isDirectory() && entry.name !== 'generated').map(async entry => {
    const folder = path.join(pluginRoot, entry.name);
    const files = await readdir(folder);
    if (!files.includes('manifest.ts')) return undefined;
    const bundled = await build({ entryPoints: [path.join(folder, 'manifest.ts')], bundle: true, write: false, format: 'esm',
      platform: 'neutral', metafile: true });
    for (const input of Object.keys(bundled.metafile.inputs)) {
      const source = path.resolve(input);
      if (source !== path.join(folder, 'manifest.ts') && !['src/shared', 'src/core'].some(layer => source.startsWith(path.join(root, layer) + path.sep))) {
        throw new Error('Plugin manifests can import only shared contracts: ' + entry.name);
      }
    }
    const { default: manifest } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
    const filesByPhase = Object.fromEntries(phases.map(phase => [phase, files.find(file => file === phase + '.ts' || file === phase + '.tsx')]));
    if (manifest.id !== 'oucl.' + entry.name || !/^\d+\.\d+\.\d+$/.test(manifest.version) || manifest.sdkVersion !== 1
      || (manifest.channels?.length && !filesByPhase.preload) || (filesByPhase.preload && !manifest.channels?.length)) {
      throw new Error('Invalid bundled plugin: ' + entry.name);
    }
    return { directory: folder, manifest, files: filesByPhase };
  }))).filter(Boolean);
}

async function readClubEdition() {
  let text;
  try { text = await readFile(path.join(clubRoot, 'edition.json'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  const edition = JSON.parse(text);
  if (edition.sdkVersion !== 1 || !Array.isArray(edition.bundled) || !Array.isArray(edition.enabledByDefault)) {
    throw new Error('Unsupported OUCL plugin edition manifest');
  }
  return edition;
}

async function readCatalog() {
  const clubEdition = await readClubEdition();
  const builtins = await readPlugins(directory);
  const clubPlugins = clubEdition ? await readPlugins(path.join(clubRoot, 'plugins')) : [];
  const plugins = [...builtins, ...clubPlugins].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id, 'en'));

  const duplicate = field => {
    const values = plugins.flatMap(plugin => plugin.manifest[field] ?? []);
    return new Set(values).size !== values.length;
  };
  if (new Set(plugins.map(plugin => plugin.manifest.id)).size !== plugins.length
    || duplicate('channels') || duplicate('events') || duplicate('services') || duplicate('tasks')
    || plugins.some(plugin => plugin.manifest.channels?.some(channel => channel.startsWith('app:')))) {
    throw new Error('Duplicate or reserved plugin registration');
  }
  const profiles = JSON.parse(await readFile(path.join(directory, 'editions.json'), 'utf8'));
  if (clubEdition) {
    const clubIds = new Set(clubPlugins.map(plugin => plugin.manifest.id));
    if (clubEdition.bundled.some(id => !clubIds.has(id)) || clubEdition.enabledByDefault.some(id => !clubIds.has(id))) {
      throw new Error('OUCL edition can add only plugins supplied by its repository');
    }
    profiles.campus = {
      ...profiles.standard,
      id: 'campus',
      bundled: [...profiles.standard.bundled, ...clubEdition.bundled],
      enabledByDefault: [...profiles.standard.enabledByDefault, ...clubEdition.enabledByDefault],
    };
  }
  const byId = new Map(plugins.map(plugin => [plugin.manifest.id, plugin.manifest]));
  for (const [id, profile] of Object.entries(profiles)) {
    const bundled = new Set(profile.bundled);
    const defaults = new Set(profile.enabledByDefault);
    const capabilities = new Set([...defaults].flatMap(key => byId.get(key)?.capabilities ?? []));
    if (profile.id !== id || bundled.size !== profile.bundled.length || defaults.size !== profile.enabledByDefault.length
      || [...bundled].some(key => !byId.has(key)) || [...defaults].some(key => !bundled.has(key))
      || [...bundled].some(key => byId.get(key).protected && !defaults.has(key))
      || [...defaults].some(key => byId.get(key).dependencies?.some(dep => !dep.optional && !defaults.has(dep.id)))
      || profile.requiredCapabilities.some(capability => !capabilities.has(capability))) {
      throw new Error('Invalid edition: ' + id);
    }
  }

  return { plugins, profiles };
}

let catalog;
function getCatalog() {
  catalog ??= readCatalog();
  return catalog;
}

export async function generatePluginTypes() {
  const { plugins } = await getCatalog();
  const generated = path.join(directory, 'generated');
  await mkdir(generated, { recursive: true });
  const interfaces = plugins.filter(item => item.files.preload).map(item => {
    const source = path.relative(generated, path.join(item.directory, item.files.preload)).split(path.sep).join('/').replace(/\.tsx?$/, '.js');
    return `ReturnType<typeof import(${JSON.stringify(source)}).default>`;
  });
  const capabilities = [...new Set(plugins.flatMap(item => item.manifest.capabilities ?? []))].sort();
  await Promise.all([
    writeFile(path.join(generated, 'launcher.ts'), '// Generated from bundled preload entries.\n'
      + 'export type BundledBridge = ' + interfaces.join('\n  & ') + ';\n'),
    writeFile(path.join(generated, 'capabilities.ts'), '// Generated from bundled plugin manifests.\n'
      + 'export const CAPABILITIES = ' + JSON.stringify(capabilities) + ' as const;\n'),
  ]);
}

export async function editionCatalog(editionId) {
  const { plugins, profiles } = await getCatalog();
  const selected = Object.hasOwn(profiles, editionId) ? profiles[editionId] : undefined;
  if (!selected && editionId === 'campus') throw new Error('Initialize .oucl-plugins before building the OUCL campus edition');
  if (!selected) throw new Error('Unknown launcher edition: ' + editionId);
  return { edition: selected, records: plugins.filter(plugin => selected.bundled.includes(plugin.manifest.id)) };
}

async function registry(phase, editionId) {
  const { edition, records } = await editionCatalog(editionId);
  const imports = [];
  const definitions = records.flatMap((item, index) => {
    const file = item.files[phase];
    if (phase !== 'main' && !file) return [];
    if (file) {
      const entry = path.join(item.directory, file).split(path.sep).join('/');
      imports.push(`import entry${index} from ${JSON.stringify(entry)};`);
    }
    return ['{ manifest: ' + JSON.stringify(item.manifest) + (file ? ', entry: entry' + index : '') + ' }'];
  });
  return imports.join('\n') + '\nexport const edition = ' + JSON.stringify(edition)
    + ';\nexport const capabilities = ' + JSON.stringify([...new Set(records.flatMap(item => item.manifest.capabilities ?? []))])
    + ';\nexport default [' + definitions.join(',\n') + '];\n';
}

export function esbuildPluginCatalog(edition = 'standard') {
  return {
    name: 'oucl-plugin-catalog',
    setup(builder) {
      builder.onResolve({ filter: /^oucl:plugins\// }, args => ({ path: args.path.slice(requestPrefix.length), namespace: 'oucl-plugin' }));
      builder.onLoad({ filter: /.*/, namespace: 'oucl-plugin' }, async args => ({
        contents: await registry(args.path, edition), resolveDir: root, loader: 'js',
      }));
    },
  };
}

export function vitePluginCatalog(edition = 'standard') {
  return {
    name: 'oucl-plugin-catalog',
    resolveId(id) { if (id === requestPrefix + 'renderer') return virtualPrefix + 'renderer'; },
    async load(id) { if (id === virtualPrefix + 'renderer') return registry('renderer', edition); },
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await generatePluginTypes();
