/** The shared selection: an ordered list of file ids and an ordered list of directory
 *  paths (API form), most recently selected last. Any feature (the tag workspace, batch
 *  operations) reads the same state through these accessors.
 *  `selectionIds()` and `mostRecentSelection()` cover files only. Use `selectedDirectories()`
 *  and `mostRecentEntry()` for directories. */

import type { ClientSelection } from './api';

let ids = $state<number[]>([]);
let dirs = $state<string[]>([]);
/** Which kind the user selected last. */
let last = $state<'file' | 'directory' | null>(null);

/** Sets `last` again after a removal, when the removed entry was the most recent one. */
function settleLast(): void {
  if (last === 'file' && ids.length === 0) last = dirs.length > 0 ? 'directory' : null;
  else if (last === 'directory' && dirs.length === 0) last = ids.length > 0 ? 'file' : null;
  else if (ids.length === 0 && dirs.length === 0) last = null;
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
  const index = ids.indexOf(fileId);
  if (index >= 0) {
    ids.splice(index, 1);
    settleLast();
  } else {
    ids.push(fileId);
    last = 'file';
  }
}

export function toggleDirectorySelection(path: string): void {
  const index = dirs.indexOf(path);
  if (index >= 0) {
    dirs.splice(index, 1);
    settleLast();
  } else {
    dirs.push(path);
    last = 'directory';
  }
}

//Altered, selecting a file clears the rest of the selection, unless ctrl is held
export function select(fileId: number, event?: MouseEvent): void {
  if (!event?.ctrlKey) {
    const selectCurrent = !ids.includes(fileId);
    clearSelection();
    if (selectCurrent) {
      ids.push(fileId);
      last = 'file';
    }
  } else {
    toggleSelection(fileId);
  }
}

/** Selects the files of a set. Ctrl keeps the rest of the selection; otherwise the files
 *  replace it. */
export function selectMany(fileIds: number[], event?: MouseEvent): void {
  if (!event?.ctrlKey) clearSelection();
  addToSelection(fileIds);
}

/** Like `select`, for a directory path. */
export function selectDirectory(path: string, event?: MouseEvent): void {
  if (!event?.ctrlKey) {
    const selectCurrent = !dirs.includes(path);
    clearSelection();
    if (selectCurrent) {
      dirs.push(path);
      last = 'directory';
    }
  } else {
    toggleDirectorySelection(path);
  }
}

/** Adds files to the selection in the given order. A file that is already selected moves
 *  to the end, so the last id becomes the most recent selection. */
export function addToSelection(fileIds: number[]): void {
  const added = fileIds.filter((id, i) => fileIds.indexOf(id) === i);
  ids = [...ids.filter((id) => !added.includes(id)), ...added];
  if (added.length > 0) last = 'file';
}

/** Adds directories to the selection in the given order. Like `addToSelection`, an
 *  already selected path moves to the end. */
export function addDirectoriesToSelection(paths: string[]): void {
  const added = paths.filter((path, i) => paths.indexOf(path) === i);
  dirs = [...dirs.filter((path) => !added.includes(path)), ...added];
  if (added.length > 0) last = 'directory';
}

export function clearSelection(): void {
  ids = [];
  dirs = [];
  last = null;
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
