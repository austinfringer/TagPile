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
  /** The zero-based page of the grid view. */
  page?: number;
  /** The page of the folder view, with the folder it belongs to. */
  folderPage?: { path: string; page: number };
}

const storageKey = (key: string) => `tagpile.page.${key}`;

export function loadPageState(key: string): PageState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? '{}') as {
      query?: unknown;
      path?: unknown;
      page?: unknown;
      folderPage?: { path?: unknown; page?: unknown } | null;
    } | null;
    const state: PageState = { query: typeof saved?.query === 'string' ? saved.query : '' };
    if (typeof saved?.path === 'string' || saved?.path === null) state.path = saved.path;
    if (typeof saved?.page === 'number' && saved.page >= 0) state.page = Math.floor(saved.page);
    const fp = saved?.folderPage;
    if (fp && typeof fp.path === 'string' && typeof fp.page === 'number' && fp.page >= 0) {
      state.folderPage = { path: fp.path, page: Math.floor(fp.page) };
    }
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
