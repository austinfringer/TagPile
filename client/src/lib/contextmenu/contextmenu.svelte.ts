import { SvelteMap } from 'svelte/reactivity';
import {
  addFilesToSet,
  createFileSet,
  deleteFileSet,
  fetchFileSets,
  fetchLibraries,
  mergeFiles,
  removeFilesFromSet,
  removeExemplar,
  removeTag,
  runAutomation,
  setFolderPreviews,
  type AutomationSummary,
  type ClientSelection,
  type ExemplarPolarity,
  type FileSetInfo,
} from '../api';
import { loadSelectionAutomations, selectionAutomations } from '../automations.svelte';
import { currentPath, openInNewTab } from '../router.svelte';
import { clearSelection, clientSelection, selectionIds } from '../selection.svelte';
import { notifySetsChanged } from '../setsStamp.svelte';
import { onSync, postSync } from '../windowSync';
import { clearTagStore } from '../tagStore.svelte';
import { showToast } from '../toast.svelte';

/** Active library id set by the workspace page, or resolved lazily from `/api/libraries`. */
let activeLibrary = $state<number | null>(null);

/** Monotonic counter bumped whenever a relationship or value changes from a menu or modal. */
let relStamp = $state(0);

export function activeLibraryId(): number | null {
  return activeLibrary;
}

export function setActiveLibraryId(libraryId: number | null): void {
  if (libraryId === null || (activeLibrary !== null && activeLibrary !== libraryId)) {
    clearTagStore();
  }
  const changed = activeLibrary !== libraryId;
  activeLibrary = libraryId;
  if (changed) void loadSelectionAutomations(libraryId);
}

export function relationshipStamp(): number {
  return relStamp;
}

export function notifyRelationshipChanged(): void {
  relStamp++;
  announceRelationshipChange();
}

/** Tells only the other windows. For a page that reloads its own data after a change. */
export function announceRelationshipChange(): void {
  postSync({ type: 'relationships' });
}

onSync('relationships', () => relStamp++);

export async function resolveLibraryId(explicit?: number | null): Promise<number> {
  if (explicit !== undefined && explicit !== null) return explicit;
  if (activeLibrary !== null) return activeLibrary;
  const libs = await fetchLibraries();
  const first = libs[0];
  if (!first) throw new Error('No library selected');
  activeLibrary = first.library_id;
  void loadSelectionAutomations(first.library_id);
  return first.library_id;
}

export async function deleteRelationship(
  fileId: number,
  tagId: number,
  libraryId?: number | null,
): Promise<void> {
  try {
    const libId = await resolveLibraryId(libraryId);
    await removeTag(libId, fileId, tagId);
    notifyRelationshipChanged();
  } catch {
    // Background context menu action: ignore network errors when no library is loaded.
  }
}

async function removeExemplarFromMenu(
  tagId: number,
  tagName: string,
  fileId: number,
): Promise<void> {
  try {
    const libId = await resolveLibraryId();
    await removeExemplar(libId, tagId, fileId);
    notifyRelationshipChanged();
    showToast(`Removed the exemplar of ${tagName}`, 'success');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** The folder view the page shows, or null in grid mode. The page sets it in folders mode
 *  and clears it on mode exit and destroy. */
export interface FolderContext {
  libraryId: number;
  /** The folder on show (API path form, '' for the root). */
  path: string;
  /** The search query that filters folder contents. */
  query: string;
  canTag: boolean;
  navigate(path: string): void;
  refresh(): void;
}

let folderContext: FolderContext | null = null;

export function getFolderContext(): FolderContext | null {
  return folderContext;
}

export function setFolderContext(context: FolderContext): void {
  folderContext = context;
}

export function clearFolderContext(): void {
  folderContext = null;
}

/** Opens a set in the file view of the page, or null when the page has none. */
let openSet: ((setId: number) => void) | null = null;

/** Sets the function that "Open set" calls. Returns a function that removes it. */
export function setSetOpener(open: (setId: number) => void): () => void {
  openSet = open;
  return () => {
    if (openSet === open) openSet = null;
  };
}

/** One clickable row in the context menu. */
export interface ContextMenuItem {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
  /** When set, the item opens a submenu with these entries; onSelect is not called. */
  children?: ContextMenuEntry[];
}

export type ContextMenuEntry = ContextMenuItem | 'separator';

/** What was right-clicked, resolved from the nearest `[data-context]` ancestor. */
export type ContextTarget =
  | {
      kind: 'tag';
      tagId: number;
      tagName: string;
      attachedFileId: number | null;
      exemplar: ExemplarPolarity | null;
    }
  | { kind: 'file'; fileId: number; fileName: string }
  | { kind: 'directory'; path: string; name: string }
  | { kind: 'generic' };

interface MenuState {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
}

let menu = $state<MenuState | null>(null);

/** State of the open menu, or null when closed. */
export function contextMenuState(): MenuState | null {
  return menu;
}

export function closeContextMenu(): void {
  menu = null;
}

/** The stub modal the context menu last asked for, or null. Modals render after the
 *  menu closes, so the menu never fights a dialog for the top layer. */
export type StubModal =
  | { kind: 'edit-tag'; tagId: number; tagName: string }
  | { kind: 'add-value'; tagId: number; tagName: string; fileId: number }
  | { kind: 'edit-relationship'; tagId: number; tagName: string; fileId: number }
  | {
      kind: 'exemplar';
      fileId: number;
      fileName: string | null;
      tagId: number | null;
      tagName: string | null;
      polarity: ExemplarPolarity;
    };

let stub = $state<StubModal | null>(null);

export function stubModal(): StubModal | null {
  return stub;
}

export function closeStubModal(): void {
  stub = null;
}

function openStub(request: StubModal): void {
  stub = request;
}

/** Resolve the nearest element carrying a `data-context` marker. */
export function contextTargetFrom(target: EventTarget | null): ContextTarget {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-context]') : null;
  if (!el) return { kind: 'generic' };
  if (el.dataset.context === 'tag') {
    const tagId = Number(el.dataset.tagId);
    if (Number.isNaN(tagId)) return { kind: 'generic' };
    const attached = el.dataset.attachedFile;
    return {
      kind: 'tag',
      tagId,
      tagName: el.dataset.tagName ?? `#${tagId}`,
      attachedFileId: attached === undefined ? null : Number(attached),
      exemplar:
        el.dataset.exemplar === 'positive' || el.dataset.exemplar === 'negative'
          ? el.dataset.exemplar
          : null,
    };
  }
  if (el.dataset.context === 'file') {
    const fileId = Number(el.dataset.fileId);
    if (Number.isNaN(fileId)) return { kind: 'generic' };
    return { kind: 'file', fileId, fileName: el.dataset.fileName ?? `#${fileId}` };
  }
  if (el.dataset.context === 'directory') {
    const path = el.dataset.directoryPath;
    if (path === undefined) return { kind: 'generic' };
    return { kind: 'directory', path, name: el.dataset.directoryName ?? path };
  }
  return { kind: 'generic' };
}

/** The set under the pointer: a set tile, or the open set view around a file. */
export interface SetTarget {
  setId: number;
  open: boolean;
}

export function setTargetFrom(target: EventTarget | null): SetTarget | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-set-id]') : null;
  const setId = el ? Number(el.dataset.setId) : NaN;
  return Number.isNaN(setId) ? null : { setId, open: el!.dataset.setOpen !== undefined };
}

/** The text input or textarea that currently has focus, if any. */
function editableFocus(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
}

function copyAvailable(): boolean {
  const el = editableFocus();
  if (el) return (el.selectionStart ?? 0) !== (el.selectionEnd ?? 0);
  return (window.getSelection()?.toString() ?? '') !== '';
}

function copySelection(): void {
  const el = editableFocus();
  const text = el
    ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
    : (window.getSelection()?.toString() ?? '');
  if (text !== '') void navigator.clipboard?.writeText(text).catch(() => {});
}

async function pasteIntoFocused(): Promise<void> {
  const el = editableFocus();
  const text = el ? await navigator.clipboard?.readText().catch(() => null) : null;
  if (!el || text === null || text === undefined) return;
  el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length);
  // setRangeText does not fire input; dispatch so bound values stay in sync.
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function selectAll(): void {
  const el = editableFocus();
  if (el) el.select();
  else window.getSelection()?.selectAllChildren(document.body);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Names what the selection holds, for the toast. */
function describeSelection(selection: ClientSelection, currentFolder: boolean): string {
  if (currentFolder) return 'the current folder';
  const parts: string[] = [];
  if (selection.fileIds?.length) parts.push(plural(selection.fileIds.length, 'file'));
  if (selection.directories?.length) parts.push(plural(selection.directories.length, 'folder'));
  return parts.join(' and ');
}

async function runOnSelection(
  a: AutomationSummary,
  selection: ClientSelection,
  currentFolder: boolean,
) {
  // `query` filters directory contents for a job that reads the database only.
  const body = { ...selection };
  if (!a.acceptsQuery) delete body.query;
  try {
    await runAutomation(a.id, body);
    showToast(`Queued ${a.name} on ${describeSelection(selection, currentFolder)}`, 'success');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** The Automations entry, or null when it must not show. */
export function automationsEntry(): ContextMenuItem | null {
  const path = currentPath();
  if (activeLibrary === null || (path !== '/' && path !== '/tag')) return null;
  const automations = selectionAutomations();
  if (automations !== null && automations.length === 0) return null;
  const folder = folderContext;
  let selection = clientSelection(folder?.query ?? '');
  let currentFolder = false;
  if (folder && !selection.fileIds && !selection.directories) {
    selection = { directories: [folder.path] };
    currentFolder = true;
  }
  const empty = !selection.fileIds && !selection.directories;
  const noop = () => {};
  return {
    label: 'Automations',
    disabled: empty,
    onSelect: noop,
    children:
      automations === null
        ? [{ label: 'Loading…', disabled: true, onSelect: noop }]
        : automations.map((a) => ({
            label: a.name,
            disabled:
              (selection.fileIds !== undefined && !a.acceptsFiles) ||
              (selection.directories !== undefined && !a.acceptsDirectories),
            onSelect: () => void runOnSelection(a, selection, currentFolder),
          })),
  };
}

async function mergeSelection(fileIds: number[]) {
  try {
    const libraryId = await resolveLibraryId();
    await mergeFiles(libraryId, fileIds, undefined, fetch, 'largest');
    clearSelection();
    notifyRelationshipChanged();
    showToast(`Merged ${plural(fileIds.length, 'file')} into the largest`, 'success');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}

async function runSetAction(action: (libraryId: number) => Promise<unknown>, done: string) {
  try {
    await action(await resolveLibraryId());
    notifySetsChanged();
    showToast(done, 'success');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** Moves every file of the other sets into the largest set, then deletes the other sets. */
async function mergeSets(sets: FileSetInfo[]) {
  const [largest, ...others] = [...sets].sort((a, b) => b.fileIds.length - a.fileIds.length);
  if (!largest) return;
  const missing = [...new Set(others.flatMap((s) => s.fileIds))].filter(
    (id) => !largest.fileIds.includes(id),
  );
  await runSetAction(
    async (libraryId) => {
      if (missing.length > 0) await addFilesToSet(libraryId, largest.setId, missing);
      for (const other of others) await deleteFileSet(libraryId, other.setId);
    },
    `Merged ${plural(sets.length, 'set')} into the largest`,
  );
}

async function setPreview(context: FolderContext, fileIds: number[]) {
  try {
    await setFolderPreviews(context.libraryId, context.path, fileIds);
    showToast(`Set ${plural(fileIds.length, 'file')} as the folder preview`, 'success');
    context.refresh();
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** The full entry list for a target: context-specific rows, a separator, then the
 *  always-available clipboard rows. */
export function entriesFor(
  target: ContextTarget,
  /** The set under the pointer, when there is one. */
  setTarget: SetTarget | null = null,
  /** The sets that hold the selected files (loaded after the menu opens). */
  selectionSets: FileSetInfo[] = [],
): ContextMenuEntry[] {
  const specific: ContextMenuItem[] = [];
  const automations = automationsEntry();
  if (target.kind === 'tag') {
    const { tagId, tagName, attachedFileId, exemplar } = target;
    if (attachedFileId !== null) {
      specific.push({
        label: 'Add Value',
        onSelect: () => openStub({ kind: 'add-value', tagId, tagName, fileId: attachedFileId }),
      });
      specific.push({
        label: 'Edit Relationship',
        onSelect: () =>
          openStub({ kind: 'edit-relationship', tagId, tagName, fileId: attachedFileId }),
      });
      specific.push({
        label: 'Delete Relationship',
        onSelect: () => void deleteRelationship(attachedFileId, tagId),
      });
      const openExemplar = (polarity: ExemplarPolarity) =>
        openStub({
          kind: 'exemplar',
          fileId: attachedFileId,
          fileName: null,
          tagId,
          tagName,
          polarity,
        });
      if (exemplar === null) {
        specific.push({ label: 'Make exemplar', onSelect: () => openExemplar('positive') });
        specific.push({ label: 'Make non-example', onSelect: () => openExemplar('negative') });
      } else {
        specific.push({
          label: 'Edit exemplar description…',
          onSelect: () => openExemplar(exemplar),
        });
        specific.push(
          exemplar === 'positive'
            ? { label: 'Make non-example', onSelect: () => openExemplar('negative') }
            : { label: 'Make exemplar', onSelect: () => openExemplar('positive') },
        );
        specific.push({
          label: 'Remove exemplar',
          onSelect: () => void removeExemplarFromMenu(tagId, tagName, attachedFileId),
        });
      }
    }
    specific.push({
      label: 'Edit Tag',
      onSelect: () => openStub({ kind: 'edit-tag', tagId, tagName }),
    });
    specific.push({ label: 'View Tag', onSelect: () => openInNewTab(`/tags/${tagId}`) });
  } else if (target.kind === 'file') {
    specific.push({ label: 'View File', onSelect: () => openInNewTab(`/files/${target.fileId}`) });
    specific.push({
      label: 'Exemplar of…',
      onSelect: () =>
        openStub({
          kind: 'exemplar',
          fileId: target.fileId,
          fileName: target.fileName,
          tagId: null,
          tagName: null,
          polarity: 'positive',
        }),
    });
    const context = folderContext;
    if (context?.canTag) {
      const selected = selectionIds();
      const ids = selected.length > 0 ? [...selected] : [target.fileId];
      specific.push({
        label: 'Set to folder preview',
        onSelect: () => void setPreview(context, ids),
      });
    }
  } else if (target.kind === 'directory') {
    const context = folderContext;
    specific.push({
      label: 'Open folder',
      onSelect: () => (context ? context.navigate(target.path) : undefined),
    });
  }
  const path = currentPath();
  const mergeIds = [...selectionIds()];
  if (mergeIds.length >= 2 && (path === '/' || path === '/tag')) {
    specific.push({ label: 'Merge', onSelect: () => void mergeSelection(mergeIds) });
  }
  if (mergeIds.length >= 1 && (path === '/' || path === '/tag')) {
    const noop = () => {};
    const children: ContextMenuItem[] = [
      {
        label: 'Create set',
        disabled: mergeIds.length < 2,
        onSelect: () =>
          void runSetAction(
            async (libraryId) => {
              await createFileSet(libraryId, mergeIds);
              clearSelection();
            },
            `Made a set of ${plural(mergeIds.length, 'file')}`,
          ),
      },
    ];
    // A submenu has one level, so each set is its own row.
    const targets = selectionSets.flatMap((set) => {
      const missing = mergeIds.filter((id) => !set.fileIds.includes(id));
      return missing.length === 0 ? [] : [{ set, missing }];
    });
    if (targets.length === 0) {
      children.push({ label: 'Add to set', disabled: true, onSelect: noop });
    }
    for (const { set, missing } of targets) {
      children.push({
        label:
          targets.length === 1 ? 'Add to set' : `Add to set: ${set.name || `Set ${set.setId}`}`,
        onSelect: () =>
          void runSetAction(
            (libraryId) => addFilesToSet(libraryId, set.setId, missing),
            `Added ${plural(missing.length, 'file')} to the set`,
          ),
      });
    }
    if (selectionSets.length >= 2) {
      children.push({ label: 'Merge sets', onSelect: () => void mergeSets(selectionSets) });
    }
    specific.push({ label: 'Set', onSelect: noop, children });
  }
  if (setTarget !== null && (path === '/' || path === '/tag')) {
    const { setId, open } = setTarget;
    const opener = openSet;
    if (!open && opener) specific.push({ label: 'Open set', onSelect: () => opener(setId) });
    // The file of a set tile is its cover, so a tile uses the selection only.
    const clicked = open && target.kind === 'file' ? [target.fileId] : [];
    const ids = mergeIds.length > 0 ? mergeIds : clicked;
    if (mergeIds.length > 0) {
      specific.push({
        label: `Add ${plural(ids.length, 'file')} to this set`,
        onSelect: () =>
          void runSetAction(
            (libraryId) => addFilesToSet(libraryId, setId, ids),
            `Added ${plural(ids.length, 'file')} to the set`,
          ),
      });
    }
    if (open && ids.length > 0) {
      specific.push({
        label: `Remove ${plural(ids.length, 'file')} from this set`,
        onSelect: () =>
          void runSetAction(
            (libraryId) => removeFilesFromSet(libraryId, setId, ids),
            `Removed ${plural(ids.length, 'file')} from the set`,
          ),
      });
    }
  }
  if (automations) specific.push(automations);
  const global: ContextMenuItem[] = [
    { label: 'Copy', disabled: !copyAvailable(), onSelect: copySelection },
    {
      label: 'Paste',
      disabled: editableFocus() === null,
      onSelect: () => void pasteIntoFocused(),
    },
    { label: 'Select All', onSelect: selectAll },
  ];
  return specific.length > 0 ? [...specific, 'separator', ...global] : global;
}

/** Most selected files to check for sets when a menu opens. */
const MAX_SET_LOOKUP = 100;

/** Finds the sets of the selected files, then adds the "Add to set" rows to the open
 *  menu. The rows stay greyed out when no selected file is in a set. */
async function addSelectionSets(
  opened: MenuState,
  target: ContextTarget,
  setTarget: SetTarget | null,
): Promise<void> {
  const ids = [...selectionIds()];
  const path = currentPath();
  if (ids.length < 2 || ids.length > MAX_SET_LOOKUP || (path !== '/' && path !== '/tag')) return;
  try {
    const libraryId = await resolveLibraryId();
    const found = new SvelteMap<number, FileSetInfo>();
    for (const list of await Promise.all(ids.map((id) => fetchFileSets(libraryId, id)))) {
      for (const set of list) found.set(set.setId, set);
    }
    if (found.size === 0 || menu !== opened) return;
    menu = { ...opened, entries: entriesFor(target, setTarget, [...found.values()]) };
  } catch {
    // The entry is optional: leave the menu as it is.
  }
}

/** Handle a `contextmenu` event. Returns false when the native menu should appear
 *  (Ctrl held, giving the user a way around the custom menu). */
export function openContextMenu(event: MouseEvent): boolean {
  if (event.ctrlKey) return false;
  event.preventDefault();
  const target = contextTargetFrom(event.target);
  const setTarget = setTargetFrom(event.target);
  menu = { x: event.clientX, y: event.clientY, entries: entriesFor(target, setTarget) };
  void addSelectionSets(menu, target, setTarget);
  return true;
}
