<script lang="ts">
  import type { FileSummary } from '../api';
  import Icon from '../Icon.svelte';
  import FileTile from '../tag/FileTile.svelte';

  /** A folded set: the cover file with a set icon and the file count. A click
   *  selects its files; a double-click opens the set. */
  let {
    file,
    setId,
    count,
    name = '',
    mode = 'file',
    missing = false,
    selected = false,
    size = 'medium',
    onclick,
    ondblclick,
  }: {
    /** The cover: the first matching file of the set. */
    file: FileSummary;
    setId: number;
    /** The number of files in the set that match. */
    count: number;
    name?: string;
    mode?: 'file' | 'location';
    missing?: boolean;
    selected?: boolean;
    size?: 'small' | 'medium' | 'large';
    onclick?: (event: MouseEvent) => void;
    ondblclick?: () => void;
  } = $props();
</script>

<div
  class="set"
  title={name ? `${name}: ${count} files` : `Set of ${count} files`}
  data-set-id={setId}
>
  <FileTile {file} {mode} {missing} {selected} {size} {onclick} {ondblclick} />
  <span class="badge">
    <Icon name="square-2-stack" size={12} />
    {count}
  </span>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .set {
    position: relative;
  }

  .badge {
    position: absolute;
    top: 5px;
    left: 5px;
    display: inline-flex;
    gap: 3px;
    align-items: center;
    padding: 1px 5px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
    color: $color-text-strong;
    pointer-events: none;
    background: $color-chip-bg;
    border-radius: 2px;
    opacity: 0.9;
  }
</style>
