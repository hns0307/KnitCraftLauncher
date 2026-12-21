import { useEffect, useId, useRef, useState } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { openPreferences } from './workspace-navigation.js';
import { useLauncher } from './launcher-state.js';
import { useWorkbench } from './plugins/context.js';
import type { PageContribution } from './plugins/contracts.js';
import { itemsOf } from './plugins/registry.js';
import { Icon, pageIcon } from './Icon.js';
import type { IconName } from './Icon.js';

interface Destination {
  id: string;
  name: string;
  group: string;
  icon: IconName;
  go(): void;
}

/** Local navigation only. Matching a game never installs, launches or changes the account. */
export function QuickFind({ pages }: { pages: PageContribution[] }) {
  const { contributions, failed, openTool, snapshot } = useWorkbench();
  const { instances, selectInstance, setPage } = useLauncher();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  function open(): void {
    // An attached native view would paint above a renderer modal.
    const host = document.querySelector('.quick-find');
    if (!host?.getClientRects().length || document.querySelector('dialog[open]')) return;
    setShown(true);
    dialog.current?.showModal();
    input.current?.focus();
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent): void {
      if (event.isComposing || event.defaultPrevented || event.shiftKey || event.altKey) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        open();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => { window.removeEventListener('keydown', shortcut); };
  }, []);

  const shortcuts = [
    ['storage', MESSAGES.storageTitle, 'folder'], ['java', MESSAGES.javaTitle, 'java'],
    ['launch', MESSAGES.uiLaunchSettings, 'play'], ['download', MESSAGES.downloadSettings, 'downloads'],
    ['appearance', MESSAGES.uiAppearance, 'palette'], ['plugins', MESSAGES.pluginsTitle, 'layers'],
  ] as const;
  const destinations: Destination[] = shown ? [
    ...pages.filter(page => !page.hidden || page.route === 'tasks').map(page => ({
      id: page.id, name: page.route === 'tasks' ? W.tasks : MESSAGES[page.label], group: W.pages,
      icon: pageIcon(page.route), go: () => { setPage(page.route); },
    })),
    ...itemsOf(contributions, 'tab').filter(item => item.group === 'center' && !failed.has(item.id)).map(item => ({
      id: item.id, name: MESSAGES[item.label], group: W.tools, icon: 'tools' as const, go: () => { openTool(item.id); },
    })),
    ...shortcuts.filter(([key]) => {
      if (key === 'plugins') return Boolean(snapshot);
      if (key !== 'appearance') return true;
      return contributions.some(item => item.id === 'oucl.appearance.editor' && !failed.has(item.id));
    }).map(([key, name, icon]) => ({
      id: 'preferences-' + key, name, group: MESSAGES.uiSettings, icon, go: () => { openPreferences(key); },
    })),
    ...instances.map(item => ({
      id: item.instanceId, name: item.displayName, group: W.library + ' · ' + item.mcVersionId, icon: 'cube' as const,
      go: () => { selectInstance(item.instanceId); setPage('home'); },
    })),
  ] : [];
  const term = query.trim().toLowerCase();
  const matches = destinations.filter(item => (item.name + ' ' + item.group).toLowerCase().includes(term));
  const current = Math.min(index, matches.length - 1);
  useEffect(() => {
    if (shown && current >= 0) document.getElementById(list + current)?.scrollIntoView({ block: 'nearest' });
  }, [shown, list, current, query]);

  function choose(item: Destination): void {
    dialog.current?.close();
    item.go();
    if (item.id.startsWith('preferences-')) return;
    requestAnimationFrame(() => {
      const main = document.querySelector('main');
      if (main) { main.scrollTop = 0; main.focus({ preventScroll: true }); }
    });
  }
  return <>
    <button className="quick-find secondary" aria-label={W.search} aria-keyshortcuts="Control+k Meta+k"
      aria-haspopup="dialog" title={W.search + ' (Ctrl+K)'} onClick={open}>
      <Icon name="search" size={16} /><span>{W.search}</span><kbd>Ctrl K</kbd>
    </button>
    <dialog className="find-dialog" ref={dialog} aria-label={W.search} onClose={() => {
      setShown(false); setIndex(0); setQuery('');
    }}>
      <div className="find-input">
        <Icon name="search" size={21} />
        <input ref={input} role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={list}
          aria-label={W.searchHint} placeholder={W.searchHint} autoComplete="off" value={query}
          aria-activedescendant={current >= 0 ? list + current : undefined}
          onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !matches.length) return;
            if (event.key === 'Enter' && matches[current]) { event.preventDefault(); choose(matches[current]); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((current + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            }
          }} />
        <button className="icon-button" aria-label={W.close} onClick={() => { dialog.current?.close(); }}><Icon name="close" /></button>
      </div>
      <div id={list} role="listbox" aria-label={W.search}>
        {matches.map((item, i) => <div id={list + i} role="option" key={item.id} aria-selected={current === i}
          onMouseDown={event => { event.preventDefault(); }} onClick={() => { choose(item); }}>
          <Icon name={item.icon} /><strong>{item.name}</strong><small>{item.group}</small>
        </div>)}
      </div>
      {!matches.length && <p className="empty-state" role="status">{W.noMatch}</p>}
      <footer><kbd>↑ ↓</kbd>{W.navigate}<kbd>Enter</kbd>{W.open}<kbd>Esc</kbd>{W.dismiss}</footer>
    </dialog>
  </>;
}
