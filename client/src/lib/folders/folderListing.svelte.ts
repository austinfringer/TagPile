/** Paged listing of one folder for the folder view (the Tag and Browse pages). Call
 *  `createFolderListing` during component initialization: it registers effects that load
 *  the listing again when the library, the path, the query, the page, or the page size
 *  changes. It follows `createFileSearch`. */

import { untrack } from 'svelte';
import { ApiError, listFolder, type FileSummary, type FolderListing } from '../api';
import { setsStamp } from '../setsStamp.svelte';
import { loadPageState, savePageState } from '../pageState';

export interface FolderListingOptions {
  /** The library to list, or null while there is none. */
  libraryId: () => number | null;
  /** The folder to list, in the API path form. '' is the root. */
  path: () => string;
  /** The search query that filters the contents. Debounce it in the caller. */
  query: () => string;
  /** Entries per page. */
  pageSize: () => number;
  /** Collapse the sets of the folder into set entries. */
  sets?: boolean;
  /** False pauses loading, for a page that is not in folder mode. */
  enabled?: () => boolean;
  /** Receives the files of each loaded page. */
  onFiles?: (files: FileSummary[]) => void;
  /** Called with the path when the server says the folder does not exist. */
  onMissingFolder?: (path: string) => void;
  /** Stores the page under this page key (`lib/pageState.ts`) and starts on it when the
   *  stored page belongs to the same folder. */
  stateKey?: string;
  /** For tests. */
  fetch?: typeof fetch;
}

export interface FolderListingState {
  /** Zero-based index of the current page. */
  readonly page: number;
  /** The loaded page, or null before the first reply. */
  readonly results: FolderListing | null;
  readonly error: string | null;
  /** Total page count, at least one so that a readout never shows 0. */
  readonly pageCount: number;
  goToPage(page: number): void;
  /** Drops the loaded page, for a library change. */
  reset(): void;
  /** Loads the current page again, after a change such as new folder previews. */
  reload(): void;
}

export function createFolderListing(options: FolderListingOptions): FolderListingState {
  const savedPage = options.stateKey ? loadPageState(options.stateKey).folderPage : undefined;
  let page = $state(savedPage && savedPage.path === untrack(options.path) ? savedPage.page : 0);
  let results = $state<FolderListing | null>(null);
  let error = $state<string | null>(null);
  /** Incremented to load the page again. */
  let refresh = $state(0);
  let request = 0;

  // A new path, query, or page size goes back to the first page.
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
          // The folder shrank under us: back up to the last page that still has entries.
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
