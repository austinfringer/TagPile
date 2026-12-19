<script lang="ts">
  import FileTagList from './FileTagList.svelte';
  import StackViewerModal from './StackViewerModal.svelte';
  import { formatBytes, formatDate } from '../format';
  import { ensurePreviews, previewSource } from '../previews.svelte';
  import { tagStore } from '../tagStore.svelte';
  import type { TagGraphIndex } from '../tagGraph/model';
  import FolderPreview from '../folders/FolderPreview.svelte';
  import Button from '../Button.svelte';
  import type { FileSummary, FolderInfo, QueriedFile, TagSummary } from '../api';

  let {
    detail,
    selection,
    filesById,
    tagInfo = tagStore(),
    tagIndex = null,
    folder = null,
    directories = [],
    canTag = false,
    onResetPreview,
  }: {
    /** The most recently selected file, with locations and instances. */
    detail: QueriedFile | null;
    /** Selected file ids in selection order. */
    selection: number[];
    filesById: ReadonlyMap<number, FileSummary>;
    tagInfo?: ReadonlyMap<number, TagSummary>;
    /** The tag graph of the library. The tag list groups the tags by category with it. */
    tagIndex?: TagGraphIndex | null;
    /** Set when the most recent entry is a folder. It replaces the deck and the file detail. */
    folder?: FolderInfo | null;
    /** Selected folder paths, for the selection count. */
    directories?: string[];
    /** The user may tag files, so they may reset a custom folder preview. */
    canTag?: boolean;
    /** Called when the user resets the custom folder preview. */
    onResetPreview?: () => void;
  } = $props();

  /** The deck shows the last files selected, most recent on top, fanned to the top-left.
   *  Clicking it opens the full-screen stack viewer. */
  const deckFiles = $derived(selection.slice(-3));

  let viewerOpen = $state(false);

  /** Preview images for the deck cards; a file with no preview keeps its extension
   *  placeholder. */
  $effect(() => ensurePreviews(deckFiles));
  const deckSources = $derived(deckFiles.map((fileId) => previewSource(fileId)));

  function deckOffset(indexFromFront: number): { left: string; top: string } {
    return { left: `${indexFromFront * 6}px`, top: `${12 - indexFromFront * 6}px` };
  }

  function extOf(file: FileSummary | undefined, fileId: number): string {
    const name = file?.name ?? `#${fileId}`;
    const raw = file?.extension ?? /\.([^.]+)$/.exec(name)?.[1] ?? null;
    return raw ? raw.toUpperCase() : 'FILE';
  }

  const location = $derived(detail?.locations?.[0] ?? null);
</script>

<aside class="inspector">
  {#if folder}
    <FolderPreview
      previewFileIds={folder.pinnedFileIds.length > 0
        ? folder.pinnedFileIds
        : folder.previewFileIds}
      pinned={folder.pinnedFileIds.length > 0}
      iconSize={96}
    />
    <div class="inspector-list">
      <div class="metadata">
        {#each [['Name', folder.name], ['Path', folder.path === '' ? '/' : folder.path], ['Files', String(folder.fileCount)], ['Direct files', String(folder.directFileCount)], ['Subfolders', String(folder.directoryCount)], ['Missing', String(folder.missingCount)], ['Total size', formatBytes(folder.totalSize)], ['Earliest created', formatDate(folder.earliestCreated)], ['Latest modified', formatDate(folder.latestModified)], ['Selections', `${selection.length} ${selection.length === 1 ? 'file' : 'files'}, ${directories.length} ${directories.length === 1 ? 'folder' : 'folders'}`]] as [label, value] (label)}
          <div class="metadata-row">
            <span class="meta-label">{label}</span>
            <span class="meta-value">{value}</span>
          </div>
        {/each}
      </div>
      {#if folder.pinnedFileIds.length > 0 && canTag}
        <div class="metadata-row">
          <span class="meta-label">Custom preview: {folder.pinnedFileIds.length} files</span>
          <Button label="Reset to default" onclick={() => onResetPreview?.()} />
        </div>
      {/if}
    </div>
  {:else if selection.length === 0}
    <p class="placeholder">Select files in the grid to see their tags and metadata.</p>
  {:else}
    <div class="deck">
      <button
        type="button"
        class="deck-stack"
        aria-label="View selection stack"
        onclick={() => (viewerOpen = true)}
      >
        {#each deckFiles as fileId, i (fileId)}
          {@const fromFront = deckFiles.length - 1 - i}
          {@const offset = deckOffset(fromFront)}
          <div class="deck-preview" style:left={offset.left} style:top={offset.top}>
            {#if deckSources[i]}
              <img src={deckSources[i]} alt="" />
            {:else}
              <span class="deck-extension">{extOf(filesById.get(fileId), fileId)}</span>
            {/if}
          </div>
        {/each}
        <span class="deck-badge {selection.length <= 1 ? 'hidden' : ''}">
          {selection.length} files selected
        </span>
      </button>
    </div>

    {#if viewerOpen}
      <StackViewerModal {selection} {filesById} onClose={() => (viewerOpen = false)} />
    {/if}

    {#if detail}
      <div class="inspector-list">
        <div class="metadata">
          <div class="metadata-row">
            <span class="meta-label">File Name</span>
            <span class="meta-value">{detail.name}</span>
          </div>
          <div class="metadata-row">
            <span class="meta-label">File Type</span>
            <span class="meta-value">{(detail.extension ?? detail.type ?? '—').toUpperCase()}</span>
          </div>
          <div class="metadata-row">
            <span class="meta-label">File Size</span>
            <span class="meta-value">{formatBytes(detail.size)}</span>
          </div>
          <div class="metadata-row">
            <span class="meta-label">Creation Date</span>
            <span class="meta-value">{formatDate(location?.created_at)}</span>
          </div>
          <div class="metadata-row">
            <span class="meta-label">Modification Date</span>
            <span class="meta-value">{formatDate(location?.modified_at)}</span>
          </div>
          <div class="metadata-row">
            <span class="meta-label">Selections</span>
            <span class="meta-value">
              {selection.length}
              {selection.length === 1 ? 'file' : 'files'}
            </span>
          </div>
        </div>

        <FileTagList
          instances={detail.instances ?? []}
          fileId={detail.fileId}
          {tagInfo}
          index={tagIndex}
        />
      </div>
    {/if}
  {/if}
</aside>

<style lang="scss">
  @use '../../styles/variables' as *;

  .inspector {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex-shrink: 0;
    width: 350px;
    height: 100%;
    padding: 12px;
    background: $color-sidebar-bg;
  }

  .placeholder {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .deck-stack {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    padding: 0;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .hidden {
    display: none;
  }

  .deck-preview {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(100% - 12px);
    aspect-ratio: 1 / 1;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
    box-shadow: 0 2px 8px rgb(0 0 0 / 35%);

    img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
  }

  .deck-extension {
    font-size: 20px;
    font-weight: 600;
    color: $color-text-dim;
  }

  .deck-badge {
    position: absolute;
    right: 0;
    bottom: 0;
    padding: 4px 8px;
    font-size: 11px;
    font-weight: 600;
    color: $color-jobs-accent;
    white-space: nowrap;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
  }

  .inspector-list {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }

  .metadata {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .metadata-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
  }

  .meta-label {
    font-weight: 500;
    color: $color-text-dim;
  }

  .meta-value {
    font-weight: 600;
    color: $color-text-strong;
    text-align: right;
    overflow-wrap: break-word;
  }
</style>
