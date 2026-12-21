/** Tiny pushState router: the app shell is a single-page app whose paths (`/`, `/tag`, `/tags`,
 *  `/tags/:id`, `/files/:id`, `/libraries`, `/jobs`, `/jobs/:id`, `/settings`, `/settings/users`) the server serves identically in production.
 *  `currentPath()` is the pathname only. The query string is separate state: read it with
 *  `queryParam(name)` and change it with `setQueryParam(name, value)`. A page can keep its
 *  state in the URL this way, such as the folder path in `?path=`. */

import { SvelteURL, SvelteURLSearchParams } from 'svelte/reactivity';

let path = $state(typeof window === 'undefined' ? '/' : window.location.pathname);
let search = $state(typeof window === 'undefined' ? '' : window.location.search);

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    path = window.location.pathname;
    search = window.location.search;
  });
}

export function currentPath(): string {
  return path;
}

/** The query string of the current page, with the leading `?`, or ''. */
export function currentSearch(): string {
  return search;
}

/** Number of in-app navigations that led to the current history entry. */
const depth = () => (window.history.state as { depth?: number } | null)?.depth ?? 0;

/** The value of a query string parameter, or null when it is not there. */
export function queryParam(name: string): string | null {
  return new SvelteURLSearchParams(search).get(name);
}

/** Goes to a path, a path with a query string, or a `?query` on the current path. */
export function navigate(to: string): void {
  const url = new SvelteURL(to, window.location.origin + path);
  if (url.pathname === path && url.search === search) return;
  window.history.pushState({ depth: depth() + 1 }, '', url.pathname + url.search + url.hash);
  path = url.pathname;
  search = url.search;
}

/** Sets or (with null) removes a query string parameter of the current page. It adds a
 *  history entry, or replaces the current one with `replace`. */
export function setQueryParam(
  name: string,
  value: string | null,
  options: { replace?: boolean } = {},
): void {
  const params = new SvelteURLSearchParams(search);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const qs = params.toString();
  const next = qs ? `?${qs}` : '';
  if (next === search) return;
  const url = path + next;
  if (options.replace) {
    window.history.replaceState(window.history.state, '', url);
  } else {
    window.history.pushState({ depth: depth() + 1 }, '', url);
  }
  search = next;
}

/** Returns to the page the user came from. Goes to `fallback` when the current page is
 *  the first page of the session, such as after a direct link or a reload. */
export function goBack(fallback: string): void {
  if (depth() > 0) window.history.back();
  else navigate(fallback);
}

/** Opens an app path in a new browser tab. */
export function openInNewTab(to: string): void {
  window.open(to, '_blank', 'noopener');
}
