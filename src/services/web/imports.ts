import { publishInstanceAddon } from '../install/instance-addon.js';
import type { AddonStorage } from '../install/instance-addon.js';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { WEB_ERRORS } from '../../shared/contracts/web-extensions.js';
import type { WebErrorCode } from '../../shared/contracts/web-extensions.js';
import { ModrinthModClient } from '../mods/modrinth.js';
import type { ResourceService } from '../resources/service.js';
import { guardDirectory, readRegular } from '../storage/files.js';
import type { WebFileProof } from './classify.js';
import { MAX_INSPECT_BYTES } from './classify.js';
import { WebError } from './errors.js';

export type WebImportStorage = AddonStorage;
export interface WebImportOptions {
  storage?: WebImportStorage;
  resources?: Pick<ResourceService, 'download'>;
  resourceProvider?: () => Pick<ResourceService, 'download'> | undefined;
  canImportPack?: () => boolean;
  canRetryPack?: (taskId: string) => Promise<boolean>;
  transport?: typeof fetch;
  installPack?: (source: WebImportFile, name: string, authorize: () => boolean) => Promise<{ taskId: string }>;
}
export interface WebImportFile { file: string; filename: string; proof: WebFileProof }

async function fileChecked(file: string, proof: WebFileProof): Promise<void> {
  await guardDirectory(path.dirname(file));
  const bytes = await readRegular(file, MAX_INSPECT_BYTES);
  if (!bytes || bytes.length !== proof.size || createHash('sha256').update(bytes).digest('hex') !== proof.sha256) throw new WebError('UNAVAILABLE');
}

/** A browser file only becomes a native operation through an approved, digest-bound import path. */
export class WebImports {
  private readonly platform: ModrinthModClient;
  constructor(private readonly options: WebImportOptions) {
    this.platform = new ModrinthModClient(options.transport);
  }

  get hasPackImport(): boolean { return this.options.installPack !== undefined && (this.options.canImportPack?.() ?? true); }

  /** Reuse only confirmed, unchanged bytes. The install service owns the previous task's outcome. */
  async installPack(source: WebImportFile, name: string, authorize: () => boolean, previousTaskId?: string): Promise<{ taskId: string }> {
    if (!this.hasPackImport || !this.options.installPack || source.proof.kind !== 'modpack') throw new WebError('UNSUPPORTED_IMPORT');
    if (!name || name.length > 80 || name !== name.trim() || /[\p{C}]/u.test(name)) throw new WebError('INVALID_ARGUMENT');
    if (!authorize()) throw new WebError('INVALID_SENDER');
    if (previousTaskId && !await this.options.canRetryPack?.(previousTaskId)) throw new WebError('REQUEST_CONFLICT');
    await fileChecked(source.file, source.proof);
    if (!authorize()) throw new WebError('INVALID_SENDER');
    if (!this.hasPackImport) throw new WebError('UNSUPPORTED_IMPORT');
    return this.options.installPack(source, name, authorize);
  }

  /** Delegates Java archives to authoritative Modrinth metadata and the ordinary OUCL resource plan. */
  async prepareMod(source: WebImportFile, authorize: () => boolean): Promise<void> {
    const resources = this.options.resourceProvider?.() ?? this.options.resources;
    if (!resources || source.proof.kind !== 'mod') throw new WebError('UNSUPPORTED_IMPORT');
    await fileChecked(source.file, source.proof);
    const { sha512, size, sha1 } = source.proof;
    const version = (await this.platform.byHashes([sha512])).get(sha512);
    const verified = version?.files.find(file => file.sha512 === sha512 && file.sha1 === sha1 && file.size === size);
    if (!version || !verified || !verified.filename.toLowerCase().endsWith('.jar')) throw new WebError('UNSUPPORTED_IMPORT');
    if (!authorize()) throw new WebError('INVALID_SENDER');
    if (this.options.resourceProvider && this.options.resourceProvider() !== resources) throw new WebError('UNSUPPORTED_IMPORT');
    await resources.download(randomUUID(), { projectId: version.projectId, versionId: version.versionId, fileId: sha1 });
  }

  /** Publishes an add-only client zip under the usual game-directory lease. */
  async installAddon(source: WebImportFile, instanceId: string, expectedRevision: number, authorize: () => boolean): Promise<void> {
    const storage = this.options.storage;
    const kind = source.proof.kind;
    if (!storage || kind !== 'shader' && kind !== 'resourcepack') throw new WebError('UNSUPPORTED_IMPORT');
    await publishInstanceAddon(storage, { ...source, kind, verify: file => fileChecked(file, source.proof) },
      instanceId, expectedRevision, authorize);
  }
}

export function mapWebImportFailure(error: unknown): WebError {
  if (error instanceof WebError) return error;
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'NAME_CONFLICT') return new WebError('FILE_EXISTS');
  if (typeof error === 'object' && error !== null && 'code' in error && WEB_ERRORS.includes(error.code as WebErrorCode)) {
    return new WebError(error.code as WebErrorCode);
  }
  return new WebError('UNAVAILABLE');
}
