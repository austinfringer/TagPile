<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import { fetchFolderInfo, type FileSummary, type FolderEntry, type FolderInfo } from '../api';
  import Button from '../Button.svelte';
  import FolderView from '../folders/FolderView.svelte';
  import { orderKeeper } from '../lists';
  import { selectedDirectories, selectionCount, selectionIds } from '../selection.svelte';

  /** The selected files and folders, shown as plain tiles in place of the grid. */
  let {
    libraryId,
    filesById,
    tileSize = 'medium',
    onClose,
    onNavigate,
    onOpenFile,
  }: {
    libraryId: number;
    /** The page keeps the selected files in this map (`loadSelectedFiles`). */
    filesById: ReadonlyMap<number, FileSummary>;
    tileSize?: 'small' | 'medium' | 'large';
    onClose: () => void;
    /** A double-click on a folder. */
    onNavigate: (path: string) => void;
    /** A double-click on a file: the ids of the files on show, then the one that opened. */
    onOpenFile?: (fileIds: number[], fileId: number, locationId: number) => void;
  } = $props();

  /** The most file tiles to show. */
  const MAX_SHOWN = 500;

  // A click moves an entry to the end of the selection, but its tile must not move.
  const orderFiles = orderKeeper<number>();
  const orderFolders = orderKeeper<string>();
  const fileIds = $derived(orderFiles(selectionIds()));
  const paths = $derived(orderFolders(selectedDirectories()));

  const folderInfo = new SvelteMap<string, FolderInfo>();
  $effect(() => {
    const lib = libraryId;
    for (const path of paths) {
      if (folderInfo.has(path)) continue;
      fetchFolderInfo(lib, path)
        .then((info) => folderInfo.set(path, info))
        .catch(() => {
          // The folder shows with no preview and no count.
        });
    }
  });

  const shownFiles = $derived(
    fileIds.slice(0, MAX_SHOWN).flatMap((id) => {
      const file = filesById.get(id);
      return file ? [file] : [];
    }),
  );

  const entries = $derived<FolderEntry[]>([
    ...paths.map((path) => {
      const info = folderInfo.get(path);
      return {
        kind: 'directory' as const,
        path,
        name: path.split('/').pop() || '/',
        fileCount: info?.fileCount ?? 0,
        missingCount: info?.missingCount ?? 0,
        previewFileIds: info?.previewFileIds ?? [],
        pinned: (info?.pinnedFileIds.length ?? 0) > 0,
      };
    }),
    ...shownFiles.map((file) => ({
      kind: 'file' as const,
      locationId: file.coverLocationId,
      path: file.path,
      name: file.name,
      missing: file.missing,
      file,
      variantCount: file.variantCount,
    })),
  ]);
</script>

<div class="bar">
  <Button label="Back" onclick={onClose} />
  <span class="title">Selection</span>
  <span class="count">
    {selectionCount()} selected.
    {#if fileIds.length > MAX_SHOWN}
      The first {MAX_SHOWN} files show here.
    {/if}
    {#if selectionCount() > 0}
      Ctrl-click a tile to remove it from the selection.
    {/if}
  </span>
</div>
{#if selectionCount() === 0}
  <p class="placeholder">Nothing is selected.</p>
{:else}
  <FolderView
    {entries}
    {tileSize}
    tileMode="file"
    keepSelection
    {onNavigate}
    onOpenFile={(fileId, locationId) =>
      onOpenFile?.(
        shownFiles.map((f) => f.fileId),
        fileId,
        locationId,
      )}
  />
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .bar {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 8px 16px;
    background: $color-sidebar-bg;
  }

  .title {
    font-size: 13px;
    font-weight: 600;
  }

  .count {
    font-size: 12px;
    color: $color-text-dim;
  }

  .placeholder {
    padding: 16px;
    margin: 0;
    font-size: 13px;
    color: $color-text-dim;
  }
</style>
