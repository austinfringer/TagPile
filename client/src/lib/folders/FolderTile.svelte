<script lang="ts">
  import type { DirectoryEntry } from '../api';
  import FolderPreview from './FolderPreview.svelte';

  let {
    entry,
    selected = false,
    size = 'medium',
    onclick,
    ondblclick,
  }: {
    entry: DirectoryEntry;
    selected?: boolean;
    /** Tile size: the same widths as `FileTile`. */
    size?: 'small' | 'medium' | 'large';
    onclick?: (event: MouseEvent) => void;
    ondblclick?: (event: MouseEvent) => void;
  } = $props();

  /** Every file below the folder is missing: show the tile dim. */
  const dim = $derived(entry.fileCount > 0 && entry.missingCount >= entry.fileCount);
</script>

<button
  type="button"
  class="tile"
  class:selected
  class:dim
  class:small={size === 'small'}
  class:large={size === 'large'}
  aria-pressed={selected}
  title={entry.path}
  data-context="directory"
  data-directory-path={entry.path}
  data-directory-name={entry.name}
  onclick={(e) => onclick?.(e)}
  ondblclick={(e) => ondblclick?.(e)}
>
  <FolderPreview previewFileIds={entry.previewFileIds} pinned={entry.pinned} />
  <span class="label">
    <span class="name">{entry.name}</span>
    <span class="count" title="Files in this folder and below">{entry.fileCount}</span>
  </span>
</button>

<style lang="scss">
  @use '../../styles/variables' as *;

  .tile {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 150px;
    padding: 0;
    overflow: hidden;
    font-family: inherit;
    background: $color-chip-bg;
    border: 2px solid transparent;
    border-radius: 2px;
    cursor: pointer;

    &.selected {
      border-color: $color-jobs-accent;
    }

    &.dim {
      opacity: 0.5;
    }

    &.small {
      width: 110px;
    }

    &.large {
      width: 220px;
    }
  }

  .label {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    box-sizing: border-box;
    padding: 3px;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 10px;
    font-weight: 600;
    line-height: 1;
    color: $color-text-strong;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    padding: 1px 5px;
    font-size: 9px;
    line-height: 1.2;
    color: $color-text-dim;
    background: $color-panel-bg;
    border-radius: 8px;
  }
</style>
