import { useEffect, useState } from 'react';
import { MESSAGES } from '../shared/locales/messages.js';
import type { MessageKey } from '../shared/locales/messages.js';
import type { CatalogQuery } from '../shared/contracts/catalog.js';
import { readCatalogView } from './version-catalog.js';
import type { CatalogView } from './version-catalog.js';

const PAGE_LIMIT = 100;

/** Browses verified official metadata and passes the chosen identity to the installation confirmation. */
export function VersionCatalog({ enabled, selected, onSelect }: { enabled: boolean; selected?: string | undefined; onSelect?: (versionId: string) => void }) {
  const [request, setRequest] = useState<CatalogQuery>({ channel: 'release', limit: PAGE_LIMIT });
  const [data, setData] = useState<CatalogView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const [search, setSearch] = useState('');
  const searchTerm = search.trim().toLowerCase();
  const searching = searchTerm.length > 0;

  useEffect(() => {
    const bridge = window.oucl;
    if (!enabled || !bridge) return;
    const controller = new AbortController();
    setBusy(true);
    setError(undefined);
    void readCatalogView(bridge, request, searching, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if ('data' in result) setData(result.data);
      else setError(result.error);
    }).catch(() => {
      if (!controller.signal.aborted) setError('catalogUnavailable');
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => { controller.abort(); };
  }, [enabled, request, searching]);

  function resetPage(channel: CatalogQuery['channel']): void {
    setData(undefined);
    setRequest({ channel, limit: PAGE_LIMIT });
  }

  if (!enabled) return null;
  const items = data?.items ?? [];
  const matches = searching ? items.filter(item => item.mcVersionId.toLowerCase().includes(searchTerm)) : items;
  const nextCursor = data?.nextCursor;
  return <section className="card catalog" aria-labelledby="catalog-title"><div className="root-content">
    <h2 id="catalog-title">{MESSAGES.catalogTitle}</h2><p>{MESSAGES.catalogDescription}</p>
    <div className="catalog-toolbar"><select aria-label={MESSAGES.catalogTitle} value={request.channel} disabled={busy} onChange={event => { resetPage(event.target.value as CatalogQuery['channel']); }}>
      <option value="release">{MESSAGES.catalogRelease}</option><option value="snapshot">{MESSAGES.catalogSnapshot}</option><option value="old">{MESSAGES.catalogOld}</option>
    </select><button disabled={busy} onClick={() => { resetPage(request.channel); }}>{MESSAGES.catalogRefresh}</button></div>
    <input className="version-search" aria-label={MESSAGES.versionSearch} placeholder={MESSAGES.versionSearch} value={search} onChange={event => {
      const value = event.target.value;
      if (Boolean(value.trim()) !== searching) resetPage(request.channel);
      setSearch(value);
    }} />
    {busy && <p role="status">{MESSAGES.catalogLoading}</p>}
    {error && <p role="alert" className="form-error">{MESSAGES[error]}</p>}
    {data && <><p className="storage-note">{data.cached ? MESSAGES.catalogCached : MESSAGES.catalogFresh} · {new Date(data.fetchedAt).toLocaleString()}</p>
      <ul className="version-list">{matches.map(item => <li key={item.mcVersionId} data-selected={item.mcVersionId === selected}>
        <div><strong>{item.mcVersionId}</strong><time dateTime={item.releaseTime}>{new Date(item.releaseTime).toLocaleDateString()}</time></div>
        {onSelect && <button className="version-select" aria-pressed={item.mcVersionId === selected} onClick={() => { onSelect(item.mcVersionId); }}>{item.mcVersionId === selected ? MESSAGES.selectedVersion : MESSAGES.selectVersion}</button>}
      </li>)}</ul>
      {matches.length === 0 && <p>{MESSAGES.emptyVersions}</p>}
      {nextCursor && <button disabled={busy} onClick={() => { setRequest({ ...request, cursor: nextCursor }); }}>{MESSAGES.catalogMore}</button>}
      <p className="storage-note">{MESSAGES.catalogCandidate}</p></>}
  </div></section>;
}
