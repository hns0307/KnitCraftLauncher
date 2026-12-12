import { mkdir, open, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { guardDirectory, hasCode } from '../storage/files.js';
import type { Installation } from '../storage/installation.js';
import type { StorageClient } from '../workers/storage-client.js';
import { ensureChildDirectory } from '../install/instance-files.js';
import { normalizeDataDirectory } from '../../core/path/layout.js';
import { MESSAGES } from '../../shared/locales/messages.js';
import type { RootCode, RootSelection, RootSummary } from '../../shared/contracts/roots.js';
import { planRootRelocation, repairRootLinks } from './relocation.js';

type Repository = Pick<StorageClient, 'readInstallation' | 'createInstallation' | 'relocateInstallation'
  | 'readInstances' | 'readInstance' | 'readModTransaction' | 'readResources'>;
type SelectDirectory = (relocating: boolean) => Promise<string | undefined>;

/** Fixed root failure; selected paths and OS exception strings never enter IPC. */
export class RootError extends Error {
  constructor(readonly code: RootCode) { super(code); this.name = 'RootError'; }
}
const label = `${MESSAGES.rootLabel} 1`;
function chosen(rootId: string): RootSelection { return { selection: 'chosen', rootId, label }; }

/** Registers one game library and re-associates its identity with a player-selected location. */
export class RootService {
  private choosing: Promise<RootSelection> | undefined;
  constructor(private readonly repository: Repository, private readonly protectedDirectories: readonly string[],
    private readonly reserveRelocation: () => (() => void) | undefined = () => () => {},
    private readonly worker?: string | URL) {}

  private async available(root: Installation): Promise<boolean> {
    try {
      await guardDirectory(root.dataDirectory);
      try { await guardDirectory(path.join(root.dataDirectory, 'roots')); }
      catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error;
        // 0.5.0 created the UUID namespace only when materializing the first instance.
        const index = await this.repository.readInstances();
        return !index?.data.items.some(item => item.rootId === root.rootId && item.state === 'ready');
      }
      await guardDirectory(path.join(root.dataDirectory, 'roots', root.rootId));
      return true;
    } catch { return false; }
  }

  /** Returns only opaque identity, label and availability to the renderer. */
  async list(): Promise<{ items: RootSummary[] }> {
    const record = await this.repository.readInstallation();
    if (!record) return { items: [] };
    return { items: [{ rootId: record.data.rootId, label, available: await this.available(record.data) }] };
  }

  /** Shares the native dialog and the resulting registration across concurrent retries. */
  choose(select: SelectDirectory, defaultDirectory?: string, authorized = () => true): Promise<RootSelection> {
    return this.chooseOnce(select, defaultDirectory, authorized);
  }

  /** Startup can initialize the portable default. Only a user choice can relocate a registered library. */
  ensureDefault(directory: string): Promise<RootSelection> {
    return this.chooseOnce(undefined, directory, () => true);
  }

  private chooseOnce(select: SelectDirectory | undefined, defaultDirectory: string | undefined, authorized: () => boolean): Promise<RootSelection> {
    if (this.choosing) return this.choosing;
    const pending = this.performChoice(select, defaultDirectory, authorized);
    this.choosing = pending;
    void pending.finally(() => { if (this.choosing === pending) this.choosing = undefined; }).catch(() => {});
    return pending;
  }

  private async performChoice(select: SelectDirectory | undefined, defaultDirectory: string | undefined, authorized: () => boolean): Promise<RootSelection> {
    const existing = await this.repository.readInstallation();
    if (existing && (!select || await this.available(existing.data))) return chosen(existing.data.rootId);
    let selected: string | undefined;
    if (!existing && defaultDirectory) {
      try { normalizeDataDirectory(defaultDirectory); await mkdir(defaultDirectory, { recursive: true }); }
      catch { throw new RootError('ROOT_UNAVAILABLE'); }
      selected = defaultDirectory;
    } else selected = await select?.(Boolean(existing));
    if (selected === undefined) return { selection: 'cancelled' };
    const directory = await this.checkedDirectory(selected);
    if (!authorized()) throw new RootError('INVALID_SENDER');
    if (existing) {
      if (await this.available(existing.data)) return chosen(existing.data.rootId);
      const release = this.reserveRelocation();
      if (!release) throw new RootError('ROOT_BUSY');
      try {
        const changes = await planRootRelocation(this.repository, existing.data, directory);
        if (await this.available(existing.data)) return chosen(existing.data.rootId);
        await this.probe(directory);
        if (!authorized()) throw new RootError('INVALID_SENDER');
        await repairRootLinks(directory, changes, this.worker, () => {
          if (!authorized()) throw new RootError('INVALID_SENDER');
        });
        if (await this.available(existing.data)) return chosen(existing.data.rootId);
        await guardDirectory(path.join(directory, 'roots', existing.data.rootId));
        if (!authorized()) throw new RootError('INVALID_SENDER');
        const saved = await this.repository.relocateInstallation(existing.revision, { rootId: existing.data.rootId, dataDirectory: directory });
        return chosen(saved.data.rootId);
      } catch (error) {
        if (error instanceof RootError) throw error;
        if (hasCode(error, 'STORE_BUSY')) throw new RootError('ROOT_BUSY');
        if (hasCode(error, 'EACCES') || hasCode(error, 'EPERM')) throw new RootError('PERMISSION_DENIED');
        if (['ENOENT', 'EINVAL', 'ENOTDIR', 'UNSAFE_PATH', 'INVALID_RECORD'].some(code => hasCode(error, code)) || error instanceof SyntaxError) throw new RootError('ROOT_MISMATCH');
        throw new RootError('ROOT_UNAVAILABLE');
      } finally { release(); }
    }
    await this.probe(directory);
    const rootId = randomUUID();
    try {
      await ensureChildDirectory(directory, 'roots', rootId);
      if (!authorized()) throw new RootError('INVALID_SENDER');
      const saved = await this.repository.createInstallation({ rootId, dataDirectory: directory });
      return chosen(saved.data.rootId);
    } catch (error) {
      if (error instanceof RootError) throw error;
      if (hasCode(error, 'REVISION_CONFLICT')) {
        const winner = await this.repository.readInstallation();
        if (winner) return chosen(winner.data.rootId);
      }
      throw new RootError('ROOT_UNAVAILABLE');
    }
  }

  private async checkedDirectory(selected: string): Promise<string> {
    let directory: string;
    try { normalizeDataDirectory(selected); directory = await guardDirectory(selected); }
    catch { throw new RootError('ROOT_OUT_OF_SCOPE'); }
    for (const protectedPath of this.protectedDirectories) {
      const protectedDirectory = await realpath(protectedPath);
      const contains = (value: string): boolean => value === '' || value !== '..' && !value.startsWith('..' + path.sep) && !path.isAbsolute(value);
      if (contains(path.relative(protectedDirectory, directory)) || contains(path.relative(directory, protectedDirectory))) throw new RootError('ROOT_OUT_OF_SCOPE');
    }
    return directory;
  }

  private async probe(directory: string): Promise<void> {
    const probe = path.join(directory, `.oucl-write-probe-${randomUUID()}`);
    try {
      const handle = await open(probe, 'wx');
      try { await handle.sync(); } finally { await handle.close(); }
      await unlink(probe);
    } catch { throw new RootError('PERMISSION_DENIED'); }
  }
}
