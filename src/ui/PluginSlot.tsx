import type { Capability } from '../shared/contracts/handshake.js';
import { FIXED_PACK_PLUGIN } from '../shared/plugins/builtin.js';
import { FixedPackPreview } from './FixedPackPreview.js';

const contributions = [{
  ...FIXED_PACK_PLUGIN,
  Component: FixedPackPreview,
}];

/** Mounts bundled contributions while the host advertises their capability. */
export function PluginSlot({ placement, has }: {
  placement: typeof FIXED_PACK_PLUGIN.placement;
  has: (capability: Capability) => boolean;
}) {
  return contributions.filter(item => item.placement === placement && has(item.capability))
    .map(({ id, Component }) => <Component key={id} enabled />);
}
