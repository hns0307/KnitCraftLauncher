import { exactObject, UUID_PATTERN } from './handshake.js';
import { isEditionId } from '../product.js';
import type { EditionId } from '../product.js';

export const PLUGINS_CHANNEL = 'app:plugins';
export const PLUGINS_TIMEOUT_MS = 10000;
export interface PluginAppearance {
  theme: string | null;
  workbench: string | null;
  pages: Record<string, string>;
}
export const DEFAULT_PLUGIN_APPEARANCE: PluginAppearance = { theme: null, workbench: null, pages: {} };
export type PluginState = 'enabled' | 'disabled' | 'unavailable' | 'draining';
export type PluginBlock = 'required' | 'depends' | 'busy' | 'incompatible' | 'missing' | 'cycle' | 'failed' | 'draining';
export interface PluginStatus {
  id: string;
  state: PluginState;
  defaultEnabled: boolean;
  block?: PluginBlock;
  related?: string;
}
export interface PluginSnapshot {
  edition: EditionId;
  appearance: PluginAppearance;
  plugins: PluginStatus[];
}
export type PluginAction =
  | { kind: 'list' | 'restore' }
  | { kind: 'enable'; id: string; enabled: boolean }
  | { kind: 'appearance'; appearance: PluginAppearance };
export type PluginError = PluginBlock | 'INVALID_ARGUMENT' | 'INVALID_SENDER' | 'UNSUPPORTED_CONTRACT' | 'UNAVAILABLE' | 'TIMEOUT';
export type PluginReply = { contractVersion: 1; requestId: string; ok: true; data: PluginSnapshot }
  | { contractVersion: 1; requestId: string; ok: false; error: PluginError };

const identifier = /^[a-z][a-z0-9.-]{0,79}$/;
const blocks: readonly string[] = ['required', 'depends', 'busy', 'incompatible', 'missing', 'cycle', 'failed', 'draining'];
const errors: readonly string[] = [...blocks, 'INVALID_ARGUMENT', 'INVALID_SENDER', 'UNSUPPORTED_CONTRACT', 'UNAVAILABLE', 'TIMEOUT'];

export function isPluginId(value: unknown): value is string {
  return typeof value === 'string' && identifier.test(value) && value !== '__proto__' && value !== 'constructor' && value !== 'prototype';
}

export function isPluginAppearance(input: unknown): input is PluginAppearance {
  if (!exactObject(input, ['theme', 'workbench', 'pages'])
    || !(input.theme === null || isPluginId(input.theme)) || !(input.workbench === null || isPluginId(input.workbench))) return false;
  if (typeof input.pages !== 'object' || input.pages === null || Array.isArray(input.pages)) return false;
  const entries = Object.entries(input.pages);
  return entries.length <= 32 && entries.every(([route, value]) => isPluginId(route) && isPluginId(value));
}

export function isPluginAction(input: unknown): input is PluginAction {
  if (!input || typeof input !== 'object' || !('kind' in input)) return false;
  const value = input as Record<string, unknown>;
  switch (value.kind) {
    case 'list':
    case 'restore': return exactObject(input, ['kind']);
    case 'enable': return exactObject(input, ['kind', 'id', 'enabled']) && isPluginId(value.id) && typeof value.enabled === 'boolean';
    case 'appearance': return exactObject(input, ['kind', 'appearance']) && isPluginAppearance(value.appearance);
    default: return false;
  }
}

export function isPluginReply(input: unknown, requestId: string): input is PluginReply {
  if (!input || typeof input !== 'object' || !('ok' in input)) return false;
  const value = input as Record<string, unknown>;
  if (!exactObject(value, ['contractVersion', 'requestId', 'ok', value.ok === true ? 'data' : 'error'])
    || value.contractVersion !== 1 || value.requestId !== requestId || !UUID_PATTERN.test(requestId)) return false;
  if (value.ok === false) return typeof value.error === 'string' && errors.includes(value.error);
  if (value.ok !== true || !exactObject(value.data, ['edition', 'appearance', 'plugins'])
    || !isEditionId(value.data.edition) || !isPluginAppearance(value.data.appearance)
    || !Array.isArray(value.data.plugins) || value.data.plugins.length > 256) return false;
  return value.data.plugins.every((item: unknown) => item !== null && typeof item === 'object' && 'id' in item && isPluginId(item.id)
    && 'state' in item && ['enabled', 'disabled', 'unavailable', 'draining'].includes(String(item.state))
    && 'defaultEnabled' in item && typeof item.defaultEnabled === 'boolean'
    && (!('block' in item) || typeof item.block === 'string' && blocks.includes(item.block))
    && (!('related' in item) || isPluginId(item.related)));
}
