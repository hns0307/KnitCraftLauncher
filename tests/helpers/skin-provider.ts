import { generateKeyPairSync, sign } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import type { SkinHttpResponse } from '../../src/services/skin/http.js';

export const ROLE = { id: 'aabbccddeeff412395574433221100ff', name: 'ExampleRole' };
export const OTHER = { id: 'babbccddeeff412395574433221100ff', name: 'OtherRole' };
export const ROOT = 'https://auth.example.org/api/yggdrasil/';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const METADATA = { meta: { serverName: 'Example Skin', implementationName: 'Yggdrasil API for Blessing Skin', links: { homepage: 'https://skin.example.org/' } },
  skinDomains: ['cdn.example.org'], signaturePublickey: key.publicKey.export({ format: 'pem', type: 'spki' }).toString() };
export function response(status: number, body?: unknown, headers?: Record<string, string>): SkinHttpResponse {
  return { status, body: body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body)), headers: new Headers(headers) };
}
function pngChunk(kind: string, bytes: Buffer): Buffer {
  const type = Buffer.from(kind); const chunk = Buffer.alloc(bytes.length + 12);
  chunk.writeUInt32BE(bytes.length); type.copy(chunk, 4); bytes.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}
export function texturePng(red = 0): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(64); header.writeUInt32BE(64, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc(64 * (64 * 4 + 1), 0);
  pixels[1] = red; pixels[4] = 255;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]);
}
export function profileResponse() {
  const value = Buffer.from(JSON.stringify({ profileId: ROLE.id, textures: {
    SKIN: { url: 'https://cdn.example.org/verified.png', metadata: { model: 'slim' } },
  } })).toString('base64');
  const signature = sign('RSA-SHA1', Buffer.from(value), key.privateKey).toString('base64');
  return { ...ROLE, properties: [{ name: 'textures', value, signature }, { name: 'uploadableTextures', value: 'skin' }] };
}
