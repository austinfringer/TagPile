/** The last search query and folder of a page, kept in `localStorage` under
 *  `tagpile.page.<key>`. The Browse page (`browse`) and the Tag page (`tag`) use it, so
 *  each page shows the same query and folder again after the user goes to the other page
 *  and comes back. */

export interface PageState {
  /** The search query text. */
  query: string;
  /** The folder in the API path form, or null for the grid view. Undefined when the page
   *  has not stored a view yet. */
  path?: string | null;
}

const storageKey = (key: string) => `tagpile.page.${key}`;

export function loadPageState(key: string): PageState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? '{}') as {
      query?: unknown;
      path?: unknown;
    } | null;
    const state: PageState = { query: typeof saved?.query === 'string' ? saved.query : '' };
    if (typeof saved?.path === 'string' || saved?.path === null) state.path = saved.path;
    return state;
  } catch {
    // No storage, or bad data in it.
    return { query: '' };
  }
}

/** Changes the given fields of the stored state and keeps the others. */
export function savePageState(key: string, patch: Partial<PageState>): void {
  try {
    const next = { ...loadPageState(key), ...patch };
    localStorage.setItem(storageKey(key), JSON.stringify(next));
  } catch {
    // No storage: the state lasts until the page closes.
  }
}
