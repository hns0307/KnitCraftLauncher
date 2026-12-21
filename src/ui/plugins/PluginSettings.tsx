import { useState } from 'react';
import { WORKSPACE as W } from '../../shared/locales/workspace.js';
import { Icon } from '../Icon.js';
import { MESSAGES } from '../../shared/locales/messages.js';
import { PLUGIN_ERRORS, PLUGIN_NAMES } from '../../shared/locales/plugin-messages.js';
import type { PluginAction, PluginAppearance, PluginError, PluginState } from '../../shared/contracts/plugins.js';
import { useWorkbench } from './context.js';
import { itemsOf } from './registry.js';

const stateName = {
  enabled: 'pluginEnabled', disabled: 'pluginDisabled', unavailable: 'pluginUnavailable', draining: 'pluginDraining',
} as const satisfies Record<PluginState, keyof typeof MESSAGES>;

export function PluginSettings() {
  const { snapshot, appearance, contributions, failed, apply } = useWorkbench();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PluginError>();
  if (!snapshot) return null;
  const term = query.trim().toLowerCase();
  const filtered = snapshot.plugins.filter(plugin =>
    (plugin.id + ' ' + (PLUGIN_NAMES[plugin.id] ?? '')).toLowerCase().includes(term));
  const themes = itemsOf(contributions, 'theme');
  const workbenches = itemsOf(contributions, 'workbench').filter(item => !item.id.endsWith('.default'));
  const replacements = itemsOf(contributions, 'replacement');
  const pages = itemsOf(contributions, 'page').filter(page => replacements.some(item => item.route === page.route));

  async function change(action: PluginAction): Promise<void> {
    setBusy(true);
    try { setError(await apply(action)); }
    finally { setBusy(false); }
  }

  const appearanceField = (patch: Partial<PluginAppearance>): void => { void change({ kind: 'appearance', appearance: { ...appearance, ...patch } }); };
  return <details className="settings-disclosure plugin-settings">
    <summary><Icon name="layers" /> {MESSAGES.pluginsTitle}
      <span className="muted small">{snapshot.edition === 'standard' ? W.standard : MESSAGES[snapshot.edition === 'campus' ? 'pluginEditionCampus' : 'pluginEditionMinimal']}</span>
    </summary>
    <div className="plugin-presentation">
      {themes.length > 0 && <label>{MESSAGES.pluginTheme}<select value={themes.some(item => item.id === appearance.theme) ? appearance.theme ?? '' : ''}
        disabled={busy} onChange={event => appearanceField({ theme: event.currentTarget.value || null })}>
        <option value="">{MESSAGES.pluginDefault}</option>
        {themes.map(item => <option key={item.id} value={item.id}>{MESSAGES[item.label]}</option>)}
      </select></label>}
      {workbenches.length > 0 && <label>{MESSAGES.pluginWorkbench}<select aria-label={MESSAGES.pluginWorkbench}
        value={workbenches.some(item => item.id === appearance.workbench) ? appearance.workbench ?? '' : ''}
        disabled={busy} onChange={event => appearanceField({ workbench: event.currentTarget.value || null })}>
        <option value="">{MESSAGES.pluginDefault}</option>
        {workbenches.map(item => <option key={item.id} value={item.id} disabled={failed.has(item.id)}>{MESSAGES[item.label]}</option>)}
      </select></label>}
      {pages.map(page => {
        const choices = replacements.filter(item => item.route === page.route);
        return <label key={page.id}>{MESSAGES[page.label]} · {MESSAGES.pluginPageReplacement}
          <select aria-label={MESSAGES[page.label] + ' · ' + MESSAGES.pluginPageReplacement} disabled={busy}
            value={choices.some(item => item.id === appearance.pages[page.route]) ? appearance.pages[page.route] : ''}
            onChange={event => {
              const pages = { ...appearance.pages };
              const id = event.currentTarget.value;
              if (id) pages[page.route] = id;
              else delete pages[page.route];
              appearanceField({ pages });
            }}>
            <option value="">{MESSAGES.pluginDefault}</option>
            {choices.map(item => <option key={item.id} value={item.id} disabled={failed.has(item.id)}>{MESSAGES[item.label]}</option>)}
          </select>
        </label>;
      })}
    </div>
    {error && <p role="alert" className="form-error">{PLUGIN_ERRORS[error]}</p>}
    <div className="plugin-search">
      <input type="search" value={query} aria-label={W.searchPlugins} placeholder={W.searchPlugins}
        onChange={event => { setQuery(event.currentTarget.value); }} />
      <small role="status">{filtered.length ? filtered.length + ' / ' + snapshot.plugins.length : W.noPlugins}</small>
    </div>
    <ul className="plugin-list">
      {filtered.map(plugin => <li key={plugin.id} data-plugin-id={plugin.id}>
        <div><strong>{PLUGIN_NAMES[plugin.id] ?? plugin.id}</strong>
          <small>{MESSAGES[stateName[plugin.state]]}{plugin.block && ' · ' + PLUGIN_ERRORS[plugin.block]}
            {plugin.related && ' ' + (PLUGIN_NAMES[plugin.related] ?? plugin.related)}</small></div>
        <button type="button" className="secondary" disabled={busy || plugin.state === 'draining'
          || plugin.state === 'enabled' && (plugin.block === 'required' || plugin.block === 'depends') || plugin.state === 'unavailable' && plugin.block === 'incompatible'}
          onClick={() => { void change({ kind: 'enable', id: plugin.id, enabled: plugin.state !== 'enabled' }); }}>
          {plugin.state === 'enabled' ? MESSAGES.pluginDisabled : MESSAGES.pluginEnabled}
        </button>
      </li>)}
    </ul>
  </details>;
}
