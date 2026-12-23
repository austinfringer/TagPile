<script lang="ts">
  import SetTile from '../browse/SetTile.svelte';
  import type { DirectoryEntry, FileEntry, FolderEntry, SetEntry } from '../api';
  import {
    addDirectoriesToSelection,
    addToSelection,
    captureSelection,
    isDirectorySelected,
    isSelected,
    mostRecentEntry,
    select,
    selectDirectory,
    selectMany,
  } from '../selection.svelte';
  import FileTile from '../tag/FileTile.svelte';
  import FolderTile from './FolderTile.svelte';

  let {
    entries,
    tileSize = 'medium',
    tileMode = 'location',
    onNavigate,
    onOpenFile,
    onOpenSet,
    onRangeSelect,
    keepSelection = false,
  }: {
    entries: FolderEntry[];
    tileSize?: 'small' | 'medium' | 'large';
    /** `file` for a grid of search results, `location` for a folder. */
    tileMode?: 'file' | 'location';
    /** A double-click on a folder tile. */
    onNavigate: (path: string) => void;
    /** A double-click on a file tile. */
    onOpenFile?: (fileId: number, locationId: number) => void;
    /** A double-click on a set tile. */
    onOpenSet?: (setId: number) => void;
    /** Called after a shift-click added a range of entries. */
    onRangeSelect?: (entries: FolderEntry[]) => void;
    /** A plain click keeps the rest of the selection and makes the entry the most recent. */
    keepSelection?: boolean;
  } = $props();

  /** The id that goes into the selection. */
  const selectionId = (entry: FileEntry) => entry.file.fileId;

  const keyOf = (entry: FolderEntry) => `${entry.kind}:${entry.path}`;

  /** The entries in the order of the tiles on the screen, without the set tiles. */
  const flat = $derived(
    entries.filter((entry): entry is DirectoryEntry | FileEntry => entry.kind !== 'set'),
  );

  /** The position of the most recently selected entry in the flat list, or -1. */
  function anchorIndex(): number {
    const anchor = mostRecentEntry();
    if (anchor === null) return -1;
    return flat.findIndex((e) =>
      anchor.kind === 'file'
        ? e.kind === 'file' && selectionId(e) === anchor.fileId
        : e.kind === 'directory' && e.path === anchor.path,
    );
  }

  /** Puts back the selection from before the first click of a double-click. */
  let undoClick = () => {};

  function onEntryClick(entry: DirectoryEntry | FileEntry, event: MouseEvent) {
    // The second click of a double-click does not change the selection.
    if (event.detail > 1) return;
    undoClick = captureSelection();
    const from = anchorIndex();
    const to = flat.indexOf(entry);
    if (event.shiftKey && from >= 0 && to >= 0) {
      // The range runs from the anchor to the clicked entry, so the clicked entry is last.
      const range = from <= to ? flat.slice(from, to + 1) : flat.slice(to, from + 1).reverse();
      const dirs = range.flatMap((e) => (e.kind === 'directory' ? [e.path] : []));
      const fileIds = range.flatMap((e) => (e.kind === 'file' ? [selectionId(e)] : []));
      if (entry.kind === 'file') {
        addDirectoriesToSelection(dirs);
        addToSelection(fileIds);
      } else {
        addToSelection(fileIds);
        addDirectoriesToSelection(dirs);
      }
      onRangeSelect?.(range);
    } else if (keepSelection && !event.ctrlKey) {
      if (entry.kind === 'directory') addDirectoriesToSelection([entry.path]);
      else addToSelection([selectionId(entry)]);
    } else if (entry.kind === 'directory') {
      selectDirectory(entry.path, event);
    } else {
      select(selectionId(entry), event);
    }
  }

  /** A click on a set tile selects its files. */
  function onSetClick(entry: SetEntry, event: MouseEvent) {
    if (event.detail > 1) return;
    undoClick = captureSelection();
    selectMany(entry.members.map(selectionId), event);
  }
</script>

{#snippet fileTile(entry: FileEntry)}
  <FileTile
    file={{ ...entry.file, variantCount: entry.variantCount }}
    mode={tileMode}
    size={tileSize}
    missing={entry.missing}
    selected={isSelected(selectionId(entry))}
    onclick={(event) => onEntryClick(entry, event as MouseEvent)}
    ondblclick={() => onOpenFile?.(entry.file.fileId, entry.locationId)}
  />
{/snippet}

<div class="grid">
  {#each entries as entry (keyOf(entry))}
    {#if entry.kind === 'directory'}
      <FolderTile
        {entry}
        size={tileSize}
        selected={isDirectorySelected(entry.path)}
        onclick={(event) => onEntryClick(entry, event)}
        ondblclick={() => {
          undoClick();
          onNavigate(entry.path);
        }}
      />
    {:else if entry.kind === 'set'}
      {@const cover = entry.members[0]!}
      <SetTile
        file={{ ...cover.file, variantCount: cover.variantCount }}
        setId={entry.setId}
        count={entry.members.length}
        name={entry.name}
        mode={tileMode}
        size={tileSize}
        missing={cover.missing}
        selected={entry.members.every((m) => isSelected(selectionId(m)))}
        onclick={(event) => onSetClick(entry, event)}
        ondblclick={() => {
          undoClick();
          onOpenSet?.(entry.setId);
        }}
      />
    {:else}
      {@render fileTile(entry)}
    {/if}
  {:else}
    <p class="placeholder">No files match.</p>
  {/each}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-content: flex-start;
    flex: 1;
    min-height: 0;
    padding: 16px;
    overflow-y: auto;
  }

  .placeholder {
    margin: 0;
    font-size: 13px;
    color: $color-text-dim;
  }
</style>
