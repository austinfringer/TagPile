<script lang="ts" generics="T extends string">
  /** The tab row of a page. The page draws the panel itself: give the panel the id
   *  `{idPrefix}-panel`, the role `tabpanel`, and `aria-labelledby="{idPrefix}-tab-{active}"`. */
  let {
    items,
    active,
    label,
    idPrefix,
    onSelect,
  }: {
    items: { id: T; label: string; count?: number }[];
    active: T;
    /** The accessible name of the tab list. */
    label: string;
    idPrefix: string;
    onSelect: (id: T) => void;
  } = $props();
</script>

<div class="tabs" role="tablist" aria-label={label}>
  {#each items as item (item.id)}
    <button
      type="button"
      role="tab"
      id="{idPrefix}-tab-{item.id}"
      aria-selected={active === item.id}
      aria-controls="{idPrefix}-panel"
      class:active={active === item.id}
      onclick={() => onSelect(item.id)}
    >
      {item.label}
      {#if item.count !== undefined}<span class="count">{item.count}</span>{/if}
    </button>
  {/each}
</div>

<style lang="scss">
  @use '../styles/variables' as *;

  .tabs {
    display: flex;
    flex-shrink: 0;
    gap: 2px;
    border-bottom: 1px solid $color-border;

    button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-bottom: -1px;
      padding: 8px 14px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      color: $color-text-dim;
      background: none;
      border: 0;
      border-bottom: 2px solid transparent;
      cursor: pointer;

      &:hover {
        color: $color-text-strong;
      }

      &.active {
        color: $color-text-strong;
        border-bottom-color: $color-accent;
      }
    }

    .count {
      padding: 0 5px;
      font-size: 11px;
      font-weight: 500;
      color: $color-text-dim;
      background: $color-chip-bg;
      border-radius: 2px;
    }
  }
</style>
