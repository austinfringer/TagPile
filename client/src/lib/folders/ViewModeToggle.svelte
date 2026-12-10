<script lang="ts">
  import type { ViewMode } from './folderMode.svelte';

  let { mode = $bindable('grid') }: { mode?: ViewMode } = $props();
</script>

<div class="toggle" role="group" aria-label="View mode">
  <button
    type="button"
    aria-label="Grid"
    title="Grid"
    aria-pressed={mode === 'grid'}
    onclick={() => (mode = 'grid')}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 2h8l4 4v16H6z" />
      <path d="M14 2v4h4" />
    </svg>
  </button>
  <button
    type="button"
    aria-label="Folders"
    title="Folders"
    aria-pressed={mode === 'folders'}
    onclick={() => (mode = 'folders')}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 5h7l2 3h11v12H2z" />
    </svg>
  </button>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .toggle {
    display: inline-flex;
    flex: none;
    overflow: hidden;
    border-radius: 2px;
    background: $color-chip-bg;
  }

  button {
    display: flex;
    align-items: center;
    padding: 5px 9px;
    color: $color-text-dim;
    background: transparent;
    border: 0;
    cursor: pointer;

    &[aria-pressed='true'] {
      color: $color-text-strong;
      background: $color-border;
    }
  }

  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linejoin: round;
  }
</style>
