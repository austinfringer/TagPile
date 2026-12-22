<script lang="ts">
  import type { SvelteSet } from 'svelte/reactivity';
  import SetPane from '../browse/SetPane.svelte';
  import SetTile from '../browse/SetTile.svelte';
  import type { DirectoryEntry, FileEntry, FolderEntry, SetEntry } from '../api';
  import {
    addDirectoriesToSelection,
    addToSelection,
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
    openSets,
    tileMode = 'location',
    onNavigate,
    onOpenFile,
    onRangeSelect,
  }: {
    entries: FolderEntry[];
    tileSize?: 'small' | 'medium' | 'large';
    /** The ids of the unfolded sets. Without it, a set entry shows folded. */
    openSets?: SvelteSet<number>;
    /** `file` for a grid of search results, `location` for a folder. */
    tileMode?: 'file' | 'location';
    /** A double-click on a folder tile. */
    onNavigate: (path: string) => void;
    /** A double-click on a file tile. */
    onOpenFile?: (fileId: number, locationId: number) => void;
    /** Called after a shift-click added a range of entries. */
    onRangeSelect?: (entries: FolderEntry[]) => void;
  } = $props();

  /** The id that goes into the selection. */
  const selectionId = (entry: FileEntry) => entry.file.fileId;

  const keyOf = (entry: FolderEntry) => `${entry.kind}:${entry.path}`;

  /** The entries with each set replaced by its files: the order of the tiles on the screen. */
  const flat = $derived(
    entries.flatMap((entry): (DirectoryEntry | FileEntry)[] =>
      entry.kind === 'set' ? entry.members : [entry],
    ),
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

  function onEntryClick(entry: DirectoryEntry | FileEntry, event: MouseEvent) {
    // The second click of a double-click does not change the selection.
    if (event.detail > 1) return;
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
    } else if (entry.kind === 'directory') {
      selectDirectory(entry.path, event);
    } else {
      select(selectionId(entry), event);
    }
  }

  /** A click on a folded set unfolds it and selects its files. */
  function onSetClick(entry: SetEntry, event: MouseEvent) {
    if (event.detail > 1) return;
    openSets?.add(entry.setId);
    selectMany(entry.members.map(selectionId), event);
  }
</script>

{#snippet fileTile(entry: FileEntry, inSet: boolean)}
  <FileTile
    file={{ ...entry.file, variantCount: entry.variantCount }}
    mode={tileMode}
    size={tileSize}
    missing={entry.missing}
    selected={isSelected(selectionId(entry))}
    onclick={(event) => onEntryClick(entry, event as MouseEvent)}
    ondblclick={inSet ? undefined : () => onOpenFile?.(entry.file.fileId, entry.locationId)}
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
        ondblclick={() => onNavigate(entry.path)}
      />
    {:else if entry.kind === 'set'}
      {#if openSets?.has(entry.setId)}
        <SetPane setId={entry.setId} name={entry.name} onfold={() => openSets?.delete(entry.setId)}>
          {#each entry.members as member (member.locationId)}
            {@render fileTile(member, true)}
          {/each}
        </SetPane>
      {:else}
        {@const cover = entry.members[0]!}
        <SetTile
          file={{ ...cover.file, variantCount: cover.variantCount }}
          count={entry.members.length}
          name={entry.name}
          mode={tileMode}
          size={tileSize}
          missing={cover.missing}
          selected={entry.members.every((m) => isSelected(selectionId(m)))}
          onclick={(event) => onSetClick(entry, event)}
        />
      {/if}
    {:else}
      {@render fileTile(entry, false)}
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
