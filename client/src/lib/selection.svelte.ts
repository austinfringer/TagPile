import { untrack } from 'svelte';
import type { ClientSelection } from './api';
import { moveToEnd, without } from './lists';
import { onSync, postSync } from './windowSync';

type Kind = 'file' | 'directory';

interface SelectionState {
  ids: number[];
  dirs: string[];
  last: Kind | null;
}

const EMPTY: SelectionState = { ids: [], dirs: [], last: null };

let selected = $state.raw<SelectionState>(EMPTY);
const ids = $derived(selected.ids);
const dirs = $derived(selected.dirs);
const last = $derived(selected.last);

const WINDOW_ID = Math.random().toString(36).slice(2);

let libraryId: number | null = null;
let clock = 0;
let author = WINDOW_ID;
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
    publish();
    return;
  }
  clock = theirs.clock;
  author = theirs.author;
  if (shelved) shelved = theirs.state;
  else selected = theirs.state;
});

export function connectSelection(nextLibraryId: number): void {
  if (nextLibraryId === libraryId) return;
  libraryId = nextLibraryId;
  clock = 0;
  author = WINDOW_ID;
  if (shelved) shelved = EMPTY;
  else selected = EMPTY;
  postSync({ type: 'selection-request', libraryId });
}

export function beginLocalSelection(): () => void {
  shelved = untrack(() => selected);
  selected = EMPTY;
  return () => {
    selected = shelved ?? EMPTY;
    shelved = null;
  };
}

export function captureSelection(): () => void {
  const before = selected;
  const beforeAuthor = author;
  return () => {
    if (selected === before) return;
    commit(before.ids, before.dirs, before.last, beforeAuthor);
  };
}

export function clearOwnSelection(): void {
  if (shelved || author === WINDOW_ID) clearSelection();
}

export function countOutside(fileIds: number[], directories: string[] = []): number {
  return without(ids, fileIds).length + without(dirs, directories).length;
}

export function removeFromSelection(fileIds: number[]): void {
  const left = without(ids, fileIds);
  if (left.length < ids.length) commit(left, dirs, last);
}

export function selectionIds(): number[] {
  return ids;
}

export function selectedDirectories(): string[] {
  return dirs;
}

export function selectionCount(): number {
  return ids.length + dirs.length;
}

export function isDirectorySelected(path: string): boolean {
  return dirs.includes(path);
}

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

export function select(fileId: number, event?: MouseEvent): void {
  if (event?.ctrlKey) toggleSelection(fileId);
  else if (ids.includes(fileId)) clearSelection();
  else commit([fileId], [], 'file');
}

export function selectMany(fileIds: number[], event?: MouseEvent): void {
  if (event?.ctrlKey) addToSelection(fileIds);
  else commit(moveToEnd([], fileIds), [], 'file');
}

export function selectDirectory(path: string, event?: MouseEvent): void {
  if (event?.ctrlKey) toggleDirectorySelection(path);
  else if (dirs.includes(path)) clearSelection();
  else commit([], [path], 'directory');
}

export function addToSelection(fileIds: number[]): void {
  if (fileIds.length === 0) return;
  commit(moveToEnd(ids, fileIds), dirs, 'file');
}

export function addDirectoriesToSelection(paths: string[]): void {
  if (paths.length === 0) return;
  commit(ids, moveToEnd(dirs, paths), 'directory');
}

export function clearSelection(): void {
  if (untrack(selectionCount) > 0) commit([], [], null);
}

export function clientSelection(query = ''): ClientSelection {
  const selection: ClientSelection = {};
  if (ids.length > 0) selection.fileIds = [...ids];
  if (dirs.length > 0) {
    selection.directories = [...dirs];
    if (query.trim() !== '') selection.query = query;
  }
  return selection;
}
