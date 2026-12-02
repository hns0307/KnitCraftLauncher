import { totalmem } from 'node:os';
import { DEFAULT_SETTINGS, parseSettings } from '../storage/settings.js';
import type { StorageClient } from '../workers/storage-client.js';
import type { LaunchSettings } from '../storage/settings.js';
import { ProfileContractError } from '../../shared/contracts/profiles.js';
import { WorkerError } from '../workers/protocol.js';
import { isDownloadPreferences } from '../../shared/contracts/download-preferences.js';
import type { DownloadPreferences } from '../../shared/contracts/download-preferences.js';

/** CAS-updates only download preferences, preserving legacy launch settings and unknown-version refusal. */
export async function configureDownloads(storage: Pick<StorageClient, 'readSettings' | 'writeSettings'>, expectedRevision: number,
  preferences: DownloadPreferences): Promise<{ revision: number; data: LaunchSettings }> {
  if (!isDownloadPreferences(preferences)) throw new ProfileContractError('INVALID_ARGUMENT');
  const current = await storage.readSettings();
  if ((current?.revision ?? 0) !== expectedRevision) throw new ProfileContractError('REVISION_CONFLICT');
  try { return await storage.writeSettings(expectedRevision, parseSettings({ ...(current?.data ?? DEFAULT_SETTINGS), downloads: preferences })); }
  catch (error) { if (error instanceof WorkerError && error.code === 'REVISION_CONFLICT') throw new ProfileContractError('REVISION_CONFLICT'); throw error; }
}

export function maximumGameMemory(capacityMiB = totalmem() / 1024 ** 2): number {
  return Math.min(65536, Math.floor(capacityMiB * 0.75));
}

/** Validates capacity before CAS commit; no running process or existing game directory is changed. */
export async function updateSettings(storage: Pick<StorageClient, 'readSettings' | 'writeSettings'>, expectedRevision: number,
  patch: Partial<LaunchSettings>, capacityMiB = totalmem() / 1024 ** 2): Promise<{ revision: number; data: LaunchSettings }> {
  const current = await storage.readSettings();
  if ((current?.revision ?? 0) !== expectedRevision) throw new ProfileContractError('REVISION_CONFLICT');
  const data = parseSettings({ ...(current?.data ?? DEFAULT_SETTINGS), ...patch });
  if (data.memoryMiB > maximumGameMemory(capacityMiB)) throw new ProfileContractError('MEMORY_OUT_OF_RANGE');
  try { return await storage.writeSettings(expectedRevision, data); }
  catch (error) { if (error instanceof WorkerError && error.code === 'REVISION_CONFLICT') throw new ProfileContractError('REVISION_CONFLICT'); throw error; }
}
