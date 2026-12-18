<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';
  import { optionId } from './keys';

  let {
    id,
    items,
    key,
    active = 0,
    ariaLabel,
    maxHeight = 260,
    width,
    anchor = null,
    onActivate,
    onPick,
    row,
  }: {
    /** The listbox id. The input points `aria-controls` at it. */
    id: string;
    items: readonly T[];
    key: (item: T) => string | number;
    active?: number;
    ariaLabel: string;
    maxHeight?: number;
    /** A fixed width in px. Without it, the list is as wide as its positioned parent. */
    width?: number;
    /** A place in px in the positioned parent, such as under a text caret. Without it,
     *  the list is under the parent. */
    anchor?: { top: number; left: number } | null;
    onActivate: (index: number) => void;
    onPick: (item: T, index: number) => void;
    row: Snippet<[T, number]>;
  } = $props();

  let list = $state<HTMLUListElement | null>(null);

  // Keep the active row visible while arrowing through the list.
  $effect(() => {
    const i = active;
    list?.children[i]?.scrollIntoView?.({ block: 'nearest' });
  });
</script>

<ul
  bind:this={list}
  class="suggestions"
  role="listbox"
  {id}
  aria-label={ariaLabel}
  class:sized={width !== undefined}
  style:max-height="{maxHeight}px"
  style:width={width === undefined ? undefined : `${width}px`}
  style:top={anchor ? `${anchor.top}px` : undefined}
  style:left={anchor ? `${anchor.left}px` : undefined}
>
  {#each items as item, i (key(item))}
    <li role="option" id={optionId(id, i)} aria-selected={i === active} class:active={i === active}>
      <button
        type="button"
        tabindex="-1"
        onmousemove={() => onActivate(i)}
        onmousedown={(event) => {
          // Keep focus in the input.
          event.preventDefault();
          onPick(item, i);
        }}
      >
        {@render row(item, i)}
      </button>
    </li>
  {/each}
</ul>

<style lang="scss">
  @use '../../styles/variables' as *;

  .suggestions {
    position: absolute;
    z-index: 160;
    top: calc(100% + 4px);
    right: 0;
    left: 0;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
    list-style: none;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 50%);

    &.sized {
      right: auto;
      max-width: 100%;
    }

    li button {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 6px 8px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      text-align: left;
      background: none;
      border: 0;
      border-radius: 2px;
      cursor: pointer;
    }

    li.active button {
      background: $color-chip-bg;
    }

    /* Row parts. The rows come from the parent's snippet. */
    :global(.text) {
      font-weight: 600;
    }

    :global(.meta) {
      color: $color-text-dim;
    }

    :global(.count) {
      margin-left: auto;
      color: $color-text-dim;
      white-space: nowrap;
    }
  }
</style>
