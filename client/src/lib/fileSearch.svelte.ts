/** Paged file search for a grid page (the Tag and Browse pages). Call `createFileSearch`
 *  during component initialization: it registers effects that run the search again when
 *  the library, the query, the page, or the page size changes. */

import { untrack } from 'svelte';
import { searchFiles, type FileSummary, type SearchEntry } from './api';
import { setsStamp } from './setsStamp.svelte';
import { loadPageState, savePageState } from './pageState';

export interface FileSearchOptions {
  /** The library to search, or null while there is none. */
  libraryId: () => number | null;
  /** The query to run. Debounce it in the caller. */
  query: () => string;
  /** Entries per page. */
  pageSize: () => number;
  /** Collapse the sets: `results.entries` holds files and sets. */
  sets?: boolean;
  /** False pauses searching, for a page that is not in grid mode. */
  enabled?: () => boolean;
  /** Receives the files of each loaded page. */
  onFiles?: (files: FileSummary[]) => void;
  /** Stores the page under this page key (`lib/pageState.ts`) and starts on it. */
  stateKey?: string;
}

export interface FileSearch {
  /** Zero-based index of the current page. */
  readonly page: number;
  /** The loaded page, or null before the first reply. */
  readonly results: { total: number; files: FileSummary[]; entries: SearchEntry[] } | null;
  readonly error: string | null;
  /** Total page count, at least one so that a readout never shows 0. */
  readonly pageCount: number;
  goToPage(page: number): void;
  /** Drops the loaded page, for a library change. */
  reset(): void;
}

export function createFileSearch(options: FileSearchOptions): FileSearch {
  let page = $state(options.stateKey ? (loadPageState(options.stateKey).page ?? 0) : 0);
  let results = $state<{ total: number; files: FileSummary[]; entries: SearchEntry[] } | null>(
    null,
  );
  let error = $state<string | null>(null);
  /** The total of the last counted search, kept so that a page change does not count again. */
  let knownTotal: { key: string; total: number } | null = null;
  /** Incremented to run the search again with a count. */
  let recount = $state(0);
  let request = 0;

  // A new query or a new page size goes back to the first page.
  let previousQuery = untrack(options.query);
  let previousPageSize = untrack(options.pageSize);

  $effect(() => {
    const q = options.query();
    const size = options.pageSize();
    if (q !== previousQuery || size !== previousPageSize) {
      previousQuery = q;
      previousPageSize = size;
      page = 0;
    }
  });

  $effect(() => {
    if (options.stateKey) savePageState(options.stateKey, { page });
  });

  $effect(() => {
    const libraryId = options.libraryId();
    const q = options.query();
    const current = page;
    const size = options.pageSize();
    const enabled = options.enabled ? options.enabled() : true;
    if (libraryId === null) {
      results = null;
      return;
    }
    if (!enabled) return;
    void recount;
    const id = ++request;
    // The server counts all matches only for a new search; other pages use the kept total.
    const totalKey = `${libraryId}:${q}:${options.sets ? 1 : 0}:${setsStamp()}`;
    const keptTotal = knownTotal?.key === totalKey ? knownTotal.total : null;
    searchFiles(libraryId, q, {
      limit: size,
      offset: current * size,
      count: keptTotal === null,
      sets: options.sets,
    })
      .then((res) => {
        if (id !== request) return;
        const total = res.total ?? keptTotal ?? 0;
        if (res.files.length === 0 && current > 0) {
          if (res.total === null) {
            // The kept total can be out of date: search again with a count.
            knownTotal = null;
            recount++;
            return;
          }
          if (total > 0) {
            // The results shrank under us: back up to the last page that still has files.
            knownTotal = { key: totalKey, total };
            page = Math.ceil(total / size) - 1;
            return;
          }
        }
        knownTotal = { key: totalKey, total };
        results = {
          total,
          files: res.files,
          entries: res.entries ?? res.files.map((file) => ({ kind: 'file' as const, file })),
        };
        error = null;
        options.onFiles?.(res.files);
      })
      .catch((e) => {
        if (id === request) error = e instanceof Error ? e.message : String(e);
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
  };
}
