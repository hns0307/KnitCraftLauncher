const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');

const manifestUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const packageRoot = 'https://piston-meta.mojang.com/v1/packages/';
const versionId = '1.20.1';
const sha1 = bytes => createHash('sha1').update(bytes).digest('hex');

/** Supplies content-addressed Mojang-shaped inputs for the local test JVM. */
module.exports = function minecraftFixture(jar) {
  const responses = new Map();
  function document(name, content) {
    const bytes = Buffer.from(JSON.stringify(content));
    const digest = sha1(bytes);
    const url = packageRoot + digest + '/' + name;
    responses.set(url, bytes);
    return { url, sha1: digest, size: bytes.length };
  }
  let version = { url: packageRoot + 'a'.repeat(40) + '/' + versionId + '.json', sha1: 'a'.repeat(40) };
  if (jar) {
    const client = readFileSync(jar);
    const sha = sha1(client);
    const url = 'https://piston-data.mojang.com/v1/objects/' + sha + '/client.jar';
    responses.set(url, client);
    const asset = Buffer.from('OUCL offline fixture');
    const hash = sha1(asset);
    responses.set('https://resources.download.minecraft.net/' + hash.slice(0, 2) + '/' + hash, asset);
    const assets = document('assets.json', { objects: { 'fixture/asset.txt': { hash, size: asset.length } } });
    version = document(versionId + '.json', {
      id: versionId, type: 'release', javaVersion: { majorVersion: 17 }, mainClass: 'net.minecraft.client.main.Main',
      downloads: { client: { url, sha1: sha, size: client.length } }, libraries: [],
      assetIndex: { id: 'fixture', ...assets },
      arguments: { jvm: ['-cp', '${classpath}'], game: ['--username', '${auth_player_name}', '--gameDir', '${game_directory}'] },
    });
  }
  responses.set(manifestUrl, Buffer.from(JSON.stringify({
    versions: [{ id: versionId, type: 'release', url: version.url, sha1: version.sha1, releaseTime: '2026-10-24T00:00:00Z' }],
  })));
  let offline = false;
  let deniedRequests = 0;
  let assetGate;
  return {
    // Asset metadata is requested after durable install acceptance, before publishing any views.
    holdAssetIndex() {
      const entered = Promise.withResolvers();
      const resume = Promise.withResolvers();
      assetGate = { entered, resume };
      return { entered: entered.promise, release() { assetGate = undefined; resume.resolve(); } };
    },
    blockNetwork() { offline = true; },
    deniedRequests() { return deniedRequests; },
    async fetch(url) {
      if (offline) { deniedRequests++; throw new Error('FIXTURE_NETWORK_DISABLED'); }
      const bytes = responses.get(String(url));
      if (!bytes) throw new Error('FIXTURE_URL_UNEXPECTED');
      if (assetGate && String(url).endsWith('/assets.json')) {
        assetGate.entered.resolve();
        await assetGate.resume.promise;
      }
      return new globalThis.Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    },
  };
};
