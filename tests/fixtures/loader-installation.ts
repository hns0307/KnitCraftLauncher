import { createHash } from 'node:crypto';
import { MANIFEST_URL } from '../../src/services/catalog/transport.js';
import { installerArtifactUrl } from '../../src/services/loaders/installer-artifact.js';
import { LOADER_INSTALL_TARGETS } from '../../src/shared/contracts/loader-targets.js';
import type { LoaderKind } from '../../src/shared/contracts/loaders.js';
import { modZip } from './mod-zip.js';

const sha1 = (body: Buffer) => createHash('sha1').update(body).digest('hex');
const json = (data: unknown) => Buffer.from(JSON.stringify(data));

/** Inert archives contain metadata only. The real extractor, tool manifest reader and approval policy still run. */
function installer(files: Map<string, Buffer>, kind: 'forge' | 'neoforge', minecraft: string, version: string) {
  const forge = kind === 'forge';
  const repository = forge ? 'https://maven.minecraftforge.net/' : 'https://maven.neoforged.net/releases/';
  const group = forge ? 'net.minecraftforge' : 'net.neoforged';
  const tools = forge ? group : 'net.neoforged.installertools';
  const library = (module: string, main?: string, classifier = '', revision = '1') => {
    const [prefix, name] = module.split(':') as [string, string];
    const extension = main ? 'jar' : 'zip';
    const path = `${prefix.replaceAll('.', '/')}/${name}/${revision}/${name}-${revision}${classifier && '-' + classifier}.${extension}`;
    const url = repository + path;
    const bytes = main ? modZip([['META-INF/MANIFEST.MF', `Manifest-Version: 1.0\r\nMain-Class: ${group}.${main}\r\n\r\n`]])
      : modZip([['mappings.txt', 'fixture']]);
    files.set(url, bytes);
    return { name: `${module}:${revision}${classifier && ':' + classifier}${main ? '' : '@zip'}`,
      downloads: { artifact: { path, url, sha1: sha1(bytes), size: bytes.length } } };
  };
  const tool = library(tools + ':installertools', 'installertools.ConsoleTool');
  const splitter = library(tools + ':jarsplitter', 'jarsplitter.ConsoleTool');
  const renamer = library(group + (forge ? ':ForgeAutoRenamingTool' : ':AutoRenamingTool'), forge ? 'fart.Main' : 'art.Main', 'all');
  const patcher = library(tools + ':binarypatcher', 'binarypatcher.ConsoleTool', forge ? '' : 'fatjar');
  const mapping = library(forge ? 'de.oceanlabs.mcp:mcp_config' : 'net.neoforged:neoform', undefined, '', minecraft + '-stamp');
  const data = { MAPPINGS: { client: '[out:mappings:1@txt]' }, MOJMAPS: { client: '[out:mojmaps:1@txt]' }, MERGED_MAPPINGS: { client: '[out:merged:1@txt]' },
    BINPATCH: { client: '/data/client.lzma' }, MC_SLIM: { client: '[out:client:1:slim]' }, MC_SLIM_SHA: { client: `'${'a'.repeat(40)}'` },
    MC_EXTRA: { client: '[out:client:1:extra]' }, MC_EXTRA_SHA: { client: `'${'b'.repeat(40)}'` }, MC_SRG: { client: '[out:client:1:srg]' },
    PATCHED: { client: '[out:loader:1:client]' }, PATCHED_SHA: { client: `'${'c'.repeat(40)}'` } };
  const id = forge ? `${minecraft}-forge-${version}` : 'neoforge-' + version;
  const command = (jar: string, args: string[], outputs: Record<string, string> = {}) => ({ jar, classpath: [jar], args, outputs });
  const profile = { spec: 1, profile: forge ? 'forge' : 'NeoForge', version: id, minecraft, data,
    libraries: [tool, splitter, renamer, patcher, mapping], processors: [
      command(tool.name, ['--task', 'MCP_DATA', '--input', `[${mapping.name}]`, '--output', '{MAPPINGS}', '--key', 'mappings']),
      command(tool.name, ['--task', 'DOWNLOAD_MOJMAPS', '--version', minecraft, '--side', '{SIDE}', '--output', '{MOJMAPS}']),
      command(tool.name, ['--task', 'MERGE_MAPPING', '--left', '{MAPPINGS}', '--right', '{MOJMAPS}', '--output', '{MERGED_MAPPINGS}',
        '--classes', ...(forge ? [] : ['--fields', '--methods']), '--reverse-right']),
      command(splitter.name, ['--input', '{MINECRAFT_JAR}', '--slim', '{MC_SLIM}', '--extra', '{MC_EXTRA}', '--srg', '{MERGED_MAPPINGS}'],
        forge ? { '{MC_SLIM}': '{MC_SLIM_SHA}', '{MC_EXTRA}': '{MC_EXTRA_SHA}' } : {}),
      command(renamer.name, ['--input', '{MC_SLIM}', '--output', '{MC_SRG}', '--names', '{MERGED_MAPPINGS}', '--ann-fix', '--ids-fix', '--src-fix', '--record-fix']),
      command(patcher.name, ['--clean', '{MC_SRG}', '--output', '{PATCHED}', '--apply', '{BINPATCH}']),
    ] };
  const descriptor = { id, inheritsFrom: minecraft, type: 'release', mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    arguments: { game: [], jvm: [] }, libraries: [tool] };
  if (forge) files.set('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', json({ promos: { '1.20.1-recommended': version } }));
  else files.set('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge', json({ isSnapshot: false, versions: [version] }));
  files.set(installerArtifactUrl(kind, minecraft, version), modZip([
    ['install_profile.json', json(profile)], ['version.json', json(descriptor)], ['data/client.lzma', 'fixture'],
  ]));
}

/** Closed transport serving generated, content-addressed artifacts. No real upstream or Java is required. */
export function loaderInstallation(kind: LoaderKind, major?: number) {
  const { minecraftVersion: id, loaderVersion: version, javaMajor } = LOADER_INSTALL_TARGETS[kind];
  const files = new Map<string, Buffer>();
  const artifact = (url: string, bytes: Buffer) => {
    files.set(url, bytes);
    return { url, sha1: sha1(bytes), size: bytes.length };
  };
  const assets = json({ objects: {} });
  const mappings = Buffer.from('client mappings');
  const descriptor = json({ id, type: 'release', javaVersion: { majorVersion: major ?? javaMajor }, mainClass: 'net.minecraft.client.main.Main',
    libraries: [], downloads: { client: artifact('https://libraries.minecraft.net/fixture/client.jar', Buffer.from('inert client')),
      client_mappings: artifact(`https://piston-data.mojang.com/v1/objects/${sha1(mappings)}/client.txt`, mappings) },
    assetIndex: { id: 'fixture', ...artifact(`https://piston-meta.mojang.com/v1/packages/${sha1(assets)}/fixture.json`, assets) } });
  const url = `https://piston-meta.mojang.com/v1/packages/${sha1(descriptor)}/${id}.json`;
  files.set(url, descriptor);
  files.set(MANIFEST_URL, json({ versions: [{ id, url, sha1: sha1(descriptor), type: 'release', releaseTime: '2026-01-01T00:00:00Z' }] }));
  if (kind === 'forge' || kind === 'neoforge') installer(files, kind, id, version);
  else {
    const fabric = kind === 'fabric';
    const group = fabric ? 'net.fabricmc' : 'org.quiltmc';
    const repository = fabric ? 'https://maven.fabricmc.net/' : 'https://maven.quiltmc.org/repository/release/';
    const domain = fabric ? 'https://meta.fabricmc.net/v2' : 'https://meta.quiltmc.org/v3';
    const endpoint = `${domain}/versions/loader/${id}`;
    const maven = `${group}:${kind}-loader:${version}`;
    files.set(endpoint, json([{ loader: { version, stable: true, maven }, intermediary: { version: id, maven: 'net.fabricmc:intermediary:' + id } }]));
    files.set(`${endpoint}/${version}/profile/json`, json({ id: `${kind}-loader-${version}-${id}`, inheritsFrom: id,
      mainClass: group + '.loader.impl.launch.knot.KnotClient', arguments: { game: [], jvm: [] }, libraries: [{ name: maven, url: repository }] }));
    files.set(`${repository}${group.replaceAll('.', '/')}/${kind}-loader/${version}/${kind}-loader-${version}.jar`, Buffer.from('inert loader'));
  }
  const request: typeof fetch = async (input, options) => {
    const address = String(input);
    const bytes = files.get(address.replace(/\.sha1$/, ''));
    if (!bytes) throw new Error('Unexpected fixture request ' + address);
    const body = address.endsWith('.sha1') ? Buffer.from(sha1(bytes)) : bytes;
    return new Response(options?.method === 'HEAD' ? null : new Uint8Array(body), { headers: { 'content-length': String(body.length) } });
  };
  return { request, id, version, javaMajor };
}
