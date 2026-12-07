<script lang="ts">
  import type { ViewMode } from './folderMode.svelte';

  let { mode = $bindable('grid') }: { mode?: ViewMode } = $props();
</script>

<div class="toggle" role="group" aria-label="View mode">
  <button type="button" aria-pressed={mode === 'grid'} onclick={() => (mode = 'grid')}>
    Grid
  </button>
  <button type="button" aria-pressed={mode === 'folders'} onclick={() => (mode = 'folders')}>
    Folders
  </button>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .toggle {
    display: inline-flex;
    align-self: flex-start;
    overflow: hidden;
    border-radius: 2px;
    background: $color-chip-bg;
  }

  button {
    padding: 5px 12px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-dim;
    background: transparent;
    border: 0;
    cursor: pointer;

    &[aria-pressed='true'] {
      color: $color-text-strong;
      background: $color-border;
    }
  }
</style>
