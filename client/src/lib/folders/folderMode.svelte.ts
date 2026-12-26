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

export const VIEWER_LIMIT = 5000;

export interface FolderModeOptions {
  libraryId: () => number | null;
  query: () => string;
  pageSize: () => number;
  sets?: boolean;
  onFiles?: (files: FileSummary[]) => void;
  stateKey?: string;
}

export interface FolderMode {
  mode: ViewMode;
  readonly path: string;
  navigate(path: string): void;
  readonly listing: FolderListingState;
  readonly entries: FolderEntry[];
  readonly pageFiles: FileSummary[];
  refresh(): void;
  reset(): void;
  selectPage(): void;
  resolveFileIds(): Promise<number[]>;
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
  } catch {}
}

export function createFolderMode(options: FolderModeOptions): FolderMode {
  const inUrl = options.stateKey !== undefined;
  let localPath = $state<string | null>(storedMode() === 'folders' ? '' : null);

  function setPath(next: string | null, replace = false): void {
    if (inUrl) setQueryParam('path', next, { replace });
    else localPath = next;
  }

  if (options.stateKey && untrack(() => queryParam('path')) === null) {
    const saved = loadPageState(options.stateKey).path;
    const restored = saved === undefined ? localPath : saved;
    if (restored !== null) setPath(restored, true);
  }

  const pathParam = $derived(inUrl ? queryParam('path') : localPath);
  const mode = $derived<ViewMode>(pathParam === null ? 'grid' : 'folders');
  const path = $derived(normalizeTypedPath(pathParam ?? '') ?? '');

  function navigate(next: string): void {
    setPath(next);
  }

  $effect(() => {
    const view = mode === 'folders' ? path : null;
    if (options.stateKey) savePageState(options.stateKey, { path: view });
  });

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
    onMissingFolder: (missing) => setPath(parentPath(missing), true),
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
      if (inUrl) storeMode(next);
      setPath(next === 'folders' ? path : null);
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
