<script lang="ts">
  import { fetchFileSet, type FileEntry, type FileSummary } from '../api';
  import Button from '../Button.svelte';
  import FolderView from '../folders/FolderView.svelte';
  import { setsStamp } from '../setsStamp.svelte';

  /** The files of one set, shown as plain tiles in place of the grid. */
  let {
    libraryId,
    setId,
    tileSize = 'medium',
    onClose,
    onFiles,
    onOpenFile,
  }: {
    libraryId: number;
    setId: number;
    tileSize?: 'small' | 'medium' | 'large';
    onClose: () => void;
    /** Called with the summaries of the files after they load. */
    onFiles?: (files: FileSummary[]) => void;
    /** A double-click on a file: the ids of all files of the set, then the one that opened. */
    onOpenFile?: (fileIds: number[], fileId: number, locationId: number) => void;
  } = $props();

  let name = $state('');
  let files = $state<FileSummary[] | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    void setsStamp();
    const id = setId;
    const lib = libraryId;
    let current = true;
    fetchFileSet(lib, id)
      .then((set) => {
        if (!current) return;
        name = set.name;
        files = set.files;
        error = null;
        onFiles?.(set.files);
      })
      .catch((err: unknown) => {
        if (current) error = err instanceof Error ? err.message : String(err);
      });
    return () => {
      current = false;
    };
  });

  const entries = $derived<FileEntry[]>(
    (files ?? []).map((file) => ({
      kind: 'file',
      locationId: file.coverLocationId,
      path: file.path,
      name: file.name,
      missing: file.missing,
      file,
      variantCount: file.variantCount,
    })),
  );
</script>

<div class="bar">
  <Button label="Back" onclick={onClose} />
  <span class="title">Set{name ? `: ${name}` : ''}</span>
  {#if files}
    <span class="count">{files.length} {files.length === 1 ? 'file' : 'files'}</span>
  {/if}
</div>
{#if error}
  <p class="error">{error}</p>
{:else if files === null}
  <p class="placeholder">Loading set…</p>
{:else}
  <div class="files" data-set-id={setId} data-set-open>
    <FolderView
      {entries}
      {tileSize}
      tileMode="file"
      onNavigate={() => {}}
      onOpenFile={(fileId, locationId) =>
        onOpenFile?.(
          files!.map((f) => f.fileId),
          fileId,
          locationId,
        )}
    />
  </div>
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

  .files {
    display: contents;
  }

  .title {
    font-size: 13px;
    font-weight: 600;
  }

  .count {
    font-size: 12px;
    color: $color-text-dim;
  }

  .placeholder,
  .error {
    padding: 16px;
    margin: 0;
    font-size: 13px;
  }
</style>
