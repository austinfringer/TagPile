export interface PageState {
  query: string;
  path?: string | null;
  page?: number;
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
    return { query: '' };
  }
}

export function savePageState(key: string, patch: Partial<PageState>): void {
  try {
    const next = { ...loadPageState(key), ...patch };
    localStorage.setItem(storageKey(key), JSON.stringify(next));
  } catch {}
}
