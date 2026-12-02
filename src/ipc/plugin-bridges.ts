import type { PacksBridge } from '../shared/contracts/packs.js';
import { FIXED_PACK_PLUGIN } from '../shared/plugins/builtin.js';
import { createPacksBridge } from './preload-packs.js';

const bridgeFactories = {
  [FIXED_PACK_PLUGIN.id]: createPacksBridge,
};

/** Statically bundled bridges. Activation remains a main-process decision. */
export function createBuiltinPluginBridges(): PacksBridge {
  return bridgeFactories[FIXED_PACK_PLUGIN.id]();
}
