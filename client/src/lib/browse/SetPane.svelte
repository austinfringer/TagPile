<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';

  /** An unfolded set: a backing pane around the tiles of the set. A double-click anywhere on the
   *  pane, tiles included, folds the set. */
  let {
    setId,
    name = '',
    onfold,
    children,
  }: {
    setId: number;
    name?: string;
    onfold: () => void;
    children: Snippet;
  } = $props();

  function onDoubleClick() {
    onfold();
  }
</script>

<div
  class="pane"
  role="group"
  aria-label={name || 'Set'}
  data-set-id={setId}
  ondblclick={onDoubleClick}
>
  <button type="button" class="close" aria-label="Close set" title="Close set" onclick={onfold}>
    <Icon name="x-mark" size={14} />
  </button>
  <div class="tiles">
    {@render children()}
  </div>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .pane {
    position: relative;
    box-sizing: border-box;
    max-width: 100%;
    padding: 4px;
    background: $color-panel-bg;
    border-radius: 2px;
  }

  .close {
    position: absolute;
    top: 6px;
    right: 6px;
    z-index: 1;
    display: flex;
    padding: 2px;
    color: $color-text-strong;
    cursor: pointer;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    opacity: 0.85;

    &:hover {
      opacity: 1;
    }
  }

  .tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
</style>
