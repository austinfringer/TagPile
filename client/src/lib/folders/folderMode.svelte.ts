/** Shared logic of the Browse and Tag pages for the Folders view mode. Call
 *  `createFolderMode` during component initialization. The mode lives in the URL: a `?path=`
 *  parameter (the folder, '' for the root) means Folders. A visit without it starts in the
 *  folder that the page stored with `stateKey` (`lib/pageState.ts`), else in the mode that
 *  `localStorage` holds under `tagpile.viewMode`. */

import { untrack } from 'svelte';
import { resolveSelection, type ClientSelection, type FileSummary, type FolderEntry } from '../api';
import { loadPageState, savePageState } from '../pageState';
import { queryParam, setQueryParam } from '../router.svelte';
import {
  addDirectoriesToSelection,
  addToSelection,
  clearOwnSelection,
  clientSelection,
} from '../selection.svelte';
import { showToast } from '../toast.svelte';
import { createFolderListing, type FolderListingState } from './folderListing.svelte';
import { normalizeTypedPath, parentPath } from './path';

export type ViewMode = 'grid' | 'folders';

export const VIEW_MODE_KEY = 'tagpile.viewMode';

/** The most files that the viewer takes from a selection with folders. */
export const VIEWER_LIMIT = 5000;

export interface FolderModeOptions {
  libraryId: () => number | null;
  /** The (debounced) search query. It filters folder contents. */
  query: () => string;
  pageSize: () => number;
  /** Collapse the sets of a folder into set entries. */
  sets?: boolean;
  /** Receives every file summary that the mode loads. */
  onFiles?: (files: FileSummary[]) => void;
  /** Stores the view (grid, or the folder) under this page key, and restores it on a visit
   *  without `?path=`. Omit it for a view that must not change the stored state. */
  stateKey?: string;
}

export interface FolderMode {
  /** The mode of the page. Set it to switch. It changes `?path=`. */
  mode: ViewMode;
  /** The current folder, in the API path form. */
  readonly path: string;
  /** Goes to a folder (adds a history entry). The selection clears when the path changes. */
  navigate(path: string): void;
  readonly listing: FolderListingState;
  /** Entries of the loaded page. */
  readonly entries: FolderEntry[];
  /** The files in the entries of the page (a file can appear twice). */
  readonly pageFiles: FileSummary[];
  /** Loads the page again. */
  refresh(): void;
  /** Drops the loaded page, for a library change. */
  reset(): void;
  /** Adds all folders and files of the page to the selection. */
  selectPage(): void;
  /** The files of the selection, for the viewer: resolves the selected folders on the
   *  server (up to 5,000 files). Shows a toast when there are more. Empty on failure. */
  resolveFileIds(): Promise<number[]>;
  /** The selection for a request. The query filters the selected folders only in folder
   *  mode. A dialog keeps this value while it is open, because another window can change
   *  the selection. */
  selection(): ClientSelection;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

function storedMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'folders' ? 'folders' : 'grid';
  } catch {
    return 'grid';
  }
}

function storeMode(mode: ViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_KEY, mode);
  } catch {
    // No storage: the choice lasts until the page closes.
  }
}

export function createFolderMode(options: FolderModeOptions): FolderMode {
  // A visit with no `?path=` takes the stored folder of the page, else the stored mode.
  if (untrack(() => queryParam('path')) === null) {
    const saved = options.stateKey ? loadPageState(options.stateKey).path : undefined;
    const restored = saved === undefined ? (storedMode() === 'folders' ? '' : null) : saved;
    if (restored !== null) setQueryParam('path', restored, { replace: true });
  }

  const pathParam = $derived(queryParam('path'));
  const mode = $derived<ViewMode>(pathParam === null ? 'grid' : 'folders');
  const path = $derived(normalizeTypedPath(pathParam ?? '') ?? '');

  function navigate(next: string): void {
    setQueryParam('path', next);
  }

  $effect(() => {
    const view = mode === 'folders' ? path : null;
    if (options.stateKey) savePageState(options.stateKey, { path: view });
  });

  // A new folder clears the selection, also after the Back button. A selection that another
  // window made stays.
  let previousPath = untrack(() => path);
  $effect(() => {
    const current = path;
    if (current !== previousPath) {
      previousPath = current;
      clearOwnSelection();
    }
  });

  const listing = createFolderListing({
    libraryId: options.libraryId,
    path: () => path,
    query: options.query,
    pageSize: options.pageSize,
    sets: options.sets,
    enabled: () => mode === 'folders',
    stateKey: options.stateKey,
    onFiles: (files) => options.onFiles?.(files),
    // A folder that is gone: go to its parent without a history entry.
    onMissingFolder: (missing) => setQueryParam('path', parentPath(missing), { replace: true }),
  });

  const entries = $derived(listing.results?.entries ?? []);
  const pageFiles = $derived(
    entries.flatMap((entry) =>
      entry.kind === 'file'
        ? [entry.file]
        : entry.kind === 'set'
          ? entry.members.map((m) => m.file)
          : [],
    ),
  );

  const selection = () => clientSelection(mode === 'folders' ? options.query() : '');

  return {
    selection,
    get mode() {
      return mode;
    },
    set mode(next: ViewMode) {
      if (next === mode) return;
      storeMode(next);
      setQueryParam('path', next === 'folders' ? path : null);
    },
    get path() {
      return path;
    },
    navigate,
    listing,
    get entries() {
      return entries;
    },
    get pageFiles() {
      return pageFiles;
    },
    refresh: () => listing.reload(),
    reset: () => listing.reset(),
    selectPage() {
      addDirectoriesToSelection(
        entries.flatMap((entry) => (entry.kind === 'directory' ? [entry.path] : [])),
      );
      addToSelection(pageFiles.map((file) => file.fileId));
    },
    async resolveFileIds() {
      const libraryId = options.libraryId();
      if (libraryId === null) return [];
      try {
        const result = await resolveSelection(libraryId, selection(), VIEWER_LIMIT);
        options.onFiles?.(result.files);
        if (result.total > VIEWER_LIMIT) {
          showToast(
            `The selection has ${result.total} files. The viewer shows the first ${VIEWER_LIMIT}.`,
          );
        }
        return result.files.map((f) => f.fileId).filter((id, i, all) => all.indexOf(id) === i);
      } catch (e) {
        showToast(errorMessage(e), 'error');
        return [];
      }
    },
  };
}
