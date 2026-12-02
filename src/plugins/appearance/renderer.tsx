import { AppearanceSettings } from '../../ui/AppearanceSettings.js';
import type { Contribution } from '../../ui/plugins/contracts.js';
import { MESSAGES } from '../../shared/locales/messages.js';

function AppearanceGroup() {
  return <details className="settings-disclosure settings-appearance"><summary>{MESSAGES.uiAppearance}</summary><AppearanceSettings /></details>;
}

export default [
  { kind: 'slot', id: 'editor', slot: 'settings.groups', order: 10, component: AppearanceGroup },
] satisfies readonly Contribution[];
