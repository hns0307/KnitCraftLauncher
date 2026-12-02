import { FixedPackPreview } from '../../ui/FixedPackPreview.js';
import type { Contribution } from '../../ui/plugins/contracts.js';

function Preview() { return <FixedPackPreview enabled />; }
export default [
  { kind: 'slot', id: 'preview', slot: 'downloads.minecraft', requires: ['packs.fixed-preview.v1'], component: Preview },
] satisfies readonly Contribution[];
