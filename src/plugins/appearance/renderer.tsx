import { WORKSPACE as W } from '../../shared/locales/workspace.js';
import { Icon } from '../../ui/Icon.js';
import { useDesktop } from '../../ui/desktop-state.js';
import { themeId } from '../../ui/themes.js';
import { AppearanceSettings } from '../../ui/AppearanceSettings.js';
import type { Contribution } from '../../ui/plugins/contracts.js';
import { MESSAGES } from '../../shared/locales/messages.js';

function AppearanceGroup() {
  const theme = useDesktop(state => themeId(state.preview ?? state.snapshot.appearance));
  return <details className="settings-disclosure settings-appearance">
    <summary><Icon name="palette" /> {MESSAGES.uiAppearance}<span className="muted small">{W.themeLabel} · {W[theme]}</span></summary>
    <AppearanceSettings />
  </details>;
}

export default [
  { kind: 'slot', id: 'editor', slot: 'settings.groups', order: 10, component: AppearanceGroup },
] satisfies readonly Contribution[];
