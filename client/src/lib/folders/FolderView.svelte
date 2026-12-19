<script lang="ts">
  import type { FileEntry, FolderEntry } from '../api';
  import {
    addDirectoriesToSelection,
    addToSelection,
    isDirectorySelected,
    isSelected,
    mostRecentEntry,
    select,
    selectDirectory,
  } from '../selection.svelte';
  import FileTile from '../tag/FileTile.svelte';
  import FolderTile from './FolderTile.svelte';

  let {
    entries,
    tileSize = 'medium',
    onNavigate,
    onOpenFile,
    onRangeSelect,
  }: {
    entries: FolderEntry[];
    tileSize?: 'small' | 'medium' | 'large';
    /** A double-click on a folder tile. */
    onNavigate: (path: string) => void;
    /** A double-click on a file tile. */
    onOpenFile?: (fileId: number) => void;
    /** Called after a shift-click added a range of entries. */
    onRangeSelect?: (entries: FolderEntry[]) => void;
  } = $props();

  /** The id that goes into the selection: a member of a group stands for its primary. */
  const selectionId = (entry: FileEntry) => entry.primaryFileId ?? entry.file.fileId;

  const keyOf = (entry: FolderEntry) => `${entry.kind}:${entry.path}`;

  /** The position of the most recently selected entry in the list, or -1. */
  function anchorIndex(): number {
    const anchor = mostRecentEntry();
    if (anchor === null) return -1;
    return entries.findIndex((e) =>
      anchor.kind === 'file'
        ? e.kind === 'file' && selectionId(e) === anchor.fileId
        : e.kind === 'directory' && e.path === anchor.path,
    );
  }

  function onEntryClick(entry: FolderEntry, event: MouseEvent) {
    // The second click of a double-click does not change the selection.
    if (event.detail > 1) return;
    const from = anchorIndex();
    const to = entries.indexOf(entry);
    if (event.shiftKey && from >= 0 && to >= 0) {
      // The range runs from the anchor to the clicked entry, so the clicked entry is last.
      const range =
        from <= to ? entries.slice(from, to + 1) : entries.slice(to, from + 1).reverse();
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
    } else if (entry.kind === 'directory') {
      selectDirectory(entry.path, event);
    } else {
      select(selectionId(entry), event);
    }
  }
</script>

<div class="grid">
  {#each entries as entry (keyOf(entry))}
    {#if entry.kind === 'directory'}
      <FolderTile
        {entry}
        size={tileSize}
        selected={isDirectorySelected(entry.path)}
        onclick={(event) => onEntryClick(entry, event)}
        ondblclick={() => onNavigate(entry.path)}
      />
    {:else}
      <FileTile
        file={entry.file}
        size={tileSize}
        missing={entry.missing}
        primaryFileId={entry.primaryFileId}
        selected={isSelected(selectionId(entry))}
        onclick={(event) => onEntryClick(entry, event as MouseEvent)}
        ondblclick={() => onOpenFile?.(entry.file.fileId)}
      />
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
