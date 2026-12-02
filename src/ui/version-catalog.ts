import type { CatalogBridge, CatalogData, CatalogQuery } from '../shared/contracts/catalog.js';
import type { MessageKey } from '../shared/locales/messages.js';

export type CatalogView = Omit<CatalogData, 'page'> & CatalogData['page'];

/** Reads one page for browsing or a complete category for local search. */
export async function readCatalogView(
  bridge: Pick<CatalogBridge, 'catalog'>, query: CatalogQuery, allPages: boolean, signal: AbortSignal,
): Promise<{ data: CatalogView } | { error: MessageKey }> {
  signal.throwIfAborted();
  const first = await bridge.catalog(query);
  if (!first.ok) return { error: first.error.messageKey };
  const { page, ...metadata } = first.data;
  if (!allPages) return { data: { ...metadata, ...page } };

  const items = [...page.items];
  let cursor = page.nextCursor;
  while (cursor) {
    signal.throwIfAborted();
    const next = await bridge.catalog({ ...query, cursor });
    if (!next.ok) return { error: next.error.messageKey };
    items.push(...next.data.page.items);
    cursor = next.data.page.nextCursor;
  }
  return { data: { ...metadata, items } };
}
