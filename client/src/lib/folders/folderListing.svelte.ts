import { untrack } from 'svelte';
import { ApiError, listFolder, type FileSummary, type FolderListing } from '../api';
import { setsStamp } from '../setsStamp.svelte';
import { loadPageState, savePageState } from '../pageState';

export interface FolderListingOptions {
  libraryId: () => number | null;
  path: () => string;
  query: () => string;
  pageSize: () => number;
  sets?: boolean;
  enabled?: () => boolean;
  onFiles?: (files: FileSummary[]) => void;
  onMissingFolder?: (path: string) => void;
  stateKey?: string;
  fetch?: typeof fetch;
}

export interface FolderListingState {
  readonly page: number;
  readonly results: FolderListing | null;
  readonly error: string | null;
  readonly pageCount: number;
  goToPage(page: number): void;
  reset(): void;
  reload(): void;
}

export function createFolderListing(options: FolderListingOptions): FolderListingState {
  const savedPage = options.stateKey ? loadPageState(options.stateKey).folderPage : undefined;
  let page = $state(savedPage && savedPage.path === untrack(options.path) ? savedPage.page : 0);
  let results = $state<FolderListing | null>(null);
  let error = $state<string | null>(null);
  let refresh = $state(0);
  let request = 0;

  let previousPath = untrack(options.path);
  let previousQuery = untrack(options.query);
  let previousPageSize = untrack(options.pageSize);

  $effect(() => {
    const path = options.path();
    const q = options.query();
    const size = options.pageSize();
    if (path !== previousPath || q !== previousQuery || size !== previousPageSize) {
      previousPath = path;
      previousQuery = q;
      previousPageSize = size;
      page = 0;
    }
  });

  $effect(() => {
    if (options.stateKey && options.enabled?.() !== false) {
      savePageState(options.stateKey, { folderPage: { path: options.path(), page } });
    }
  });

  $effect(() => {
    const libraryId = options.libraryId();
    const path = options.path();
    const q = options.query();
    const current = page;
    const size = options.pageSize();
    const enabled = options.enabled ? options.enabled() : true;
    void refresh;
    void setsStamp();
    if (libraryId === null) {
      results = null;
      return;
    }
    if (!enabled) return;
    const id = ++request;
    listFolder(
      libraryId,
      path,
      { q, limit: size, offset: current * size, sets: options.sets },
      options.fetch,
    )
      .then((listing) => {
        if (id !== request) return;
        if (listing.entries.length === 0 && current > 0 && listing.total > 0) {
          page = Math.ceil(listing.total / size) - 1;
          return;
        }
        results = listing;
        error = null;
        const files: FileSummary[] = [];
        for (const entry of listing.entries) {
          if (entry.kind === 'file') {
            files.push(entry.file);
          } else if (entry.kind === 'set') {
            for (const member of entry.members) files.push(member.file);
          }
        }
        options.onFiles?.(files);
      })
      .catch((e) => {
        if (id !== request) return;
        if (e instanceof ApiError && e.status === 404) {
          options.onMissingFolder?.(path);
          return;
        }
        error = e instanceof Error ? e.message : String(e);
      });
  });

  const pageCount = $derived(
    results ? Math.max(1, Math.ceil(results.total / options.pageSize())) : 1,
  );

  return {
    get page() {
      return page;
    },
    get results() {
      return results;
    },
    get error() {
      return error;
    },
    get pageCount() {
      return pageCount;
    },
    goToPage(next: number) {
      page = Math.min(Math.max(next, 0), pageCount - 1);
    },
    reset() {
      results = null;
    },
    reload() {
      refresh++;
    },
  };
}
