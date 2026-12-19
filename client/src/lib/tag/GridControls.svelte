<script lang="ts" module>
  /** Grid tile size: scales the tile width and preview height. */
  export type TileSize = 'small' | 'medium' | 'large';

  export const TILE_SIZES: TileSize[] = ['small', 'medium', 'large'];
  export const PAGE_SIZES = [12, 24, 48, 96];
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from '../Button.svelte';
  import { sortOptions } from '../browse/query';
  import ViewModeToggle from '../folders/ViewModeToggle.svelte';
  import type { ViewMode } from '../folders/folderMode.svelte';

  let {
    mode = $bindable('grid'),
    tileSize = $bindable(),
    pageSize = $bindable(),
    page,
    pageCount,
    onPage,
    sort,
    onSort,
    children,
  }: {
    mode?: ViewMode;
    tileSize: TileSize;
    /** Entries per grid page. */
    pageSize: number;
    /** Zero-based index of the current page. */
    page: number;
    /** Total page count, or null to hide the paging buttons (no results loaded). */
    pageCount: number | null;
    onPage: (page: number) => void;
    /** The `sort:` argument of the query (`-size`), or `''` for none. */
    sort?: string;
    /** Called with the chosen `sort:` argument. Without it, the Sort dropdown does not show. */
    onSort?: (sort: string) => void;
    /** Extra controls on the same line, before the paging buttons. */
    children?: Snippet;
  } = $props();
</script>

<div class="grid-controls">
  <ViewModeToggle bind:mode />
  <select aria-label="Preview size" bind:value={tileSize}>
    <option value="small">Small preview</option>
    <option value="medium">Medium preview</option>
    <option value="large">Large preview</option>
  </select>
  <select aria-label="Entries per page" bind:value={pageSize}>
    {#each PAGE_SIZES as size (size)}
      <option value={size}>{size} per page</option>
    {/each}
  </select>
  {#if onSort}
    {@const options = sortOptions(mode)}
    <select
      aria-label="Sort"
      value={sort ?? ''}
      onchange={(event) => onSort(event.currentTarget.value)}
    >
      {#each options as option (option.value)}
        <option value={option.value}>Sort: {option.label}</option>
      {/each}
      {#if sort && !options.some((option) => option.value === sort)}
        <option value={sort}>Sort: {sort}</option>
      {/if}
    </select>
  {/if}
  {@render children?.()}
  {#if pageCount !== null}
    <div class="paging">
      <Button label="Prev" disabled={page === 0} onclick={() => onPage(page - 1)} />
      <span class="page-readout">Page {page + 1} of {pageCount}</span>
      <Button label="Next" disabled={page + 1 >= pageCount} onclick={() => onPage(page + 1)} />
    </div>
  {/if}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .grid-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  select {
    padding: 6px 10px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
  }

  .paging {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    margin-left: auto;
  }

  .page-readout {
    font-size: 12px;
    color: $color-text-dim;
  }
</style>
