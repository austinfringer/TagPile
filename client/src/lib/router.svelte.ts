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

export function currentSearch(): string {
  return search;
}

const depth = () => (window.history.state as { depth?: number } | null)?.depth ?? 0;

export function queryParam(name: string): string | null {
  return new SvelteURLSearchParams(search).get(name);
}

export function navigate(to: string): void {
  const url = new SvelteURL(to, window.location.origin + path);
  if (url.pathname === path && url.search === search) return;
  window.history.pushState({ depth: depth() + 1 }, '', url.pathname + url.search + url.hash);
  path = url.pathname;
  search = url.search;
}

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

export function goBack(fallback: string): void {
  if (depth() > 0) window.history.back();
  else navigate(fallback);
}

export function openInNewTab(to: string): void {
  window.open(to, '_blank', 'noopener');
}
