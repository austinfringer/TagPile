/** The shared selection: an ordered list of file ids and an ordered list of directory
 *  paths (API form), most recently selected last. Any feature (the tag workspace, batch
 *  operations) reads the same state through these accessors.
 *  `selectionIds()` and `mostRecentSelection()` cover files only. Use `selectedDirectories()`
 *  and `mostRecentEntry()` for directories. */

import { untrack } from 'svelte';
import type { ClientSelection } from './api';
import { moveToEnd, without } from './lists';
import { onSync, postSync } from './windowSync';

type Kind = 'file' | 'directory';

interface SelectionState {
  ids: number[];
  dirs: string[];
  /** Which kind the user selected last. */
  last: Kind | null;
}

const EMPTY: SelectionState = { ids: [], dirs: [], last: null };

let selected = $state.raw<SelectionState>(EMPTY);
const ids = $derived(selected.ids);
const dirs = $derived(selected.dirs);
const last = $derived(selected.last);

// ---- Sync: all windows of the browser that show the same library share one selection ----
//
// Each window sends the full selection after a change. The highest `clock` wins, and the
// window id breaks a tie.

// Not `crypto.randomUUID`: it does not exist on a page served over plain HTTP.
const WINDOW_ID = Math.random().toString(36).slice(2);

let libraryId: number | null = null;
let clock = 0;
/** The window that made the last change. */
let author = WINDOW_ID;
/** The shared selection while a dialog uses its own (`beginLocalSelection`), else null. */
let shelved: SelectionState | null = null;

function publish(): void {
  if (libraryId === null) return;
  postSync({ type: 'selection', libraryId, clock, author, state: shelved ?? selected });
}

function commit(
  nextIds: number[],
  nextDirs: string[],
  nextLast: Kind | null,
  by = WINDOW_ID,
): void {
  let kind = nextLast;
  if (kind === 'file' && nextIds.length === 0) kind = 'directory';
  if (kind === 'directory' && nextDirs.length === 0) kind = nextIds.length > 0 ? 'file' : null;
  selected = { ids: nextIds, dirs: nextDirs, last: kind };
  if (shelved) return;
  clock++;
  author = by;
  publish();
}

onSync('selection-request', (message) => {
  if (message.libraryId === libraryId && clock > 0) publish();
});

onSync('selection', (message) => {
  if (message.libraryId !== libraryId) return;
  const theirs = message as unknown as { clock: number; author: string; state: SelectionState };
  if (theirs.clock === clock && theirs.author === author) return;
  if (theirs.clock < clock || (theirs.clock === clock && theirs.author < author)) {
    // The other window missed a change: send it the current selection.
    publish();
    return;
  }
  clock = theirs.clock;
  author = theirs.author;
  if (shelved) shelved = theirs.state;
  else selected = theirs.state;
});

/** Shares the selection with the other windows that show this library, and takes theirs.
 *  A different library starts with an empty selection. */
export function connectSelection(nextLibraryId: number): void {
  if (nextLibraryId === libraryId) return;
  libraryId = nextLibraryId;
  clock = 0;
  author = WINDOW_ID;
  if (shelved) shelved = EMPTY;
  else selected = EMPTY;
  postSync({ type: 'selection-request', libraryId });
}

/** Gives a dialog its own empty selection, which other windows do not see. The returned
 *  function puts the shared selection back. */
export function beginLocalSelection(): () => void {
  shelved = untrack(() => selected);
  selected = EMPTY;
  return () => {
    selected = shelved ?? EMPTY;
    shelved = null;
  };
}

/** Remembers the selection. The returned function puts it back, so a double-click that
 *  opens a set or a folder does not change the selection. */
export function captureSelection(): () => void {
  const before = selected;
  const beforeAuthor = author;
  return () => {
    if (selected === before) return;
    commit(before.ids, before.dirs, before.last, beforeAuthor);
  };
}

/** Clears the selection only when this window made the last change to it. */
export function clearOwnSelection(): void {
  if (shelved || author === WINDOW_ID) clearSelection();
}

/** The number of selected files and directories that are not in the given lists. */
export function countOutside(fileIds: number[], directories: string[] = []): number {
  return without(ids, fileIds).length + without(dirs, directories).length;
}

/** Removes files that no longer exist from the selection. */
export function removeFromSelection(fileIds: number[]): void {
  const left = without(ids, fileIds);
  if (left.length < ids.length) commit(left, dirs, last);
}

/** The selected file ids in selection order. */
export function selectionIds(): number[] {
  return ids;
}

/** The selected directory paths in selection order. */
export function selectedDirectories(): string[] {
  return dirs;
}

/** The number of selected files plus selected directories. */
export function selectionCount(): number {
  return ids.length + dirs.length;
}

export function isDirectorySelected(path: string): boolean {
  return dirs.includes(path);
}

/** The last entry the user selected, or null when the selection is empty. */
export function mostRecentEntry():
  { kind: 'file'; fileId: number } | { kind: 'directory'; path: string } | null {
  if (last === 'file' && ids.length > 0) return { kind: 'file', fileId: ids[ids.length - 1]! };
  if (last === 'directory' && dirs.length > 0) {
    return { kind: 'directory', path: dirs[dirs.length - 1]! };
  }
  return null;
}

export function isSelected(fileId: number): boolean {
  return ids.includes(fileId);
}

/** The last selected file, or null when no file is selected. A directory selected after
 *  it does not count: use `mostRecentEntry` for that. */
export function mostRecentSelection(): number | null {
  return ids.length === 0 ? null : ids[ids.length - 1]!;
}

export function toggleSelection(fileId: number): void {
  if (ids.includes(fileId)) {
    commit(
      ids.filter((id) => id !== fileId),
      dirs,
      last,
    );
  } else {
    commit([...ids, fileId], dirs, 'file');
  }
}

export function toggleDirectorySelection(path: string): void {
  if (dirs.includes(path)) {
    commit(
      ids,
      dirs.filter((dir) => dir !== path),
      last,
    );
  } else {
    commit(ids, [...dirs, path], 'directory');
  }
}

//Altered, selecting a file clears the rest of the selection, unless ctrl is held
export function select(fileId: number, event?: MouseEvent): void {
  if (event?.ctrlKey) toggleSelection(fileId);
  else if (ids.includes(fileId)) clearSelection();
  else commit([fileId], [], 'file');
}

/** Selects the files of a set. Ctrl keeps the rest of the selection; otherwise the files
 *  replace it. */
export function selectMany(fileIds: number[], event?: MouseEvent): void {
  if (event?.ctrlKey) addToSelection(fileIds);
  else commit(moveToEnd([], fileIds), [], 'file');
}

/** Like `select`, for a directory path. */
export function selectDirectory(path: string, event?: MouseEvent): void {
  if (event?.ctrlKey) toggleDirectorySelection(path);
  else if (dirs.includes(path)) clearSelection();
  else commit([], [path], 'directory');
}

/** Adds files to the selection in the given order. A file that is already selected moves
 *  to the end, so the last id becomes the most recent selection. */
export function addToSelection(fileIds: number[]): void {
  if (fileIds.length === 0) return;
  commit(moveToEnd(ids, fileIds), dirs, 'file');
}

/** Adds directories to the selection in the given order. Like `addToSelection`, an
 *  already selected path moves to the end. */
export function addDirectoriesToSelection(paths: string[]): void {
  if (paths.length === 0) return;
  commit(ids, moveToEnd(dirs, paths), 'directory');
}

export function clearSelection(): void {
  // Untracked, because effects call this.
  if (untrack(selectionCount) > 0) commit([], [], null);
}

/** The selection in the form the server takes. `query` goes in only when directories are
 *  selected and the query is not empty, because it filters directory contents only. */
export function clientSelection(query = ''): ClientSelection {
  const selection: ClientSelection = {};
  if (ids.length > 0) selection.fileIds = [...ids];
  if (dirs.length > 0) {
    selection.directories = [...dirs];
    if (query.trim() !== '') selection.query = query;
  }
  return selection;
}
