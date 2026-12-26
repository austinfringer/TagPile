import { untrack } from 'svelte';
import { searchFiles, type FileSummary, type SearchEntry } from './api';
import { setsStamp } from './setsStamp.svelte';
import { loadPageState, savePageState } from './pageState';

export interface FileSearchOptions {
  libraryId: () => number | null;
  query: () => string;
  pageSize: () => number;
  sets?: boolean;
  enabled?: () => boolean;
  onFiles?: (files: FileSummary[]) => void;
  stateKey?: string;
}

export interface FileSearch {
  readonly page: number;
  readonly results: { total: number; files: FileSummary[]; entries: SearchEntry[] } | null;
  readonly error: string | null;
  readonly pageCount: number;
  goToPage(page: number): void;
  reset(): void;
}

export function createFileSearch(options: FileSearchOptions): FileSearch {
  let page = $state(options.stateKey ? (loadPageState(options.stateKey).page ?? 0) : 0);
  let results = $state<{ total: number; files: FileSummary[]; entries: SearchEntry[] } | null>(
    null,
  );
  let error = $state<string | null>(null);
  let knownTotal: { key: string; total: number } | null = null;
  let recount = $state(0);
  let request = 0;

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
            knownTotal = null;
            recount++;
            return;
          }
          if (total > 0) {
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
