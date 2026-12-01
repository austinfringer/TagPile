<script lang="ts" module>
  /** Grid tile size: scales the tile width and preview height. */
  export type TileSize = 'small' | 'medium' | 'large';

  export const TILE_SIZES: TileSize[] = ['small', 'medium', 'large'];
  export const PAGE_SIZES = [12, 24, 48, 96];
</script>

<script lang="ts">
  import Button from '../Button.svelte';

  let {
    tileSize = $bindable(),
    pageSize = $bindable(),
    page,
    pageCount,
    onPage,
  }: {
    tileSize: TileSize;
    /** Entries per grid page. */
    pageSize: number;
    /** Zero-based index of the current page. */
    page: number;
    /** Total page count, or null to hide the paging buttons (no results loaded). */
    pageCount: number | null;
    onPage: (page: number) => void;
  } = $props();
</script>

<div class="grid-controls">
  <label class="size-field">
    <span class="label">Preview size</span>
    <select bind:value={tileSize}>
      <option value="small">Small</option>
      <option value="medium">Medium</option>
      <option value="large">Large</option>
    </select>
  </label>
  <label class="size-field">
    <span class="label">Entries per page</span>
    <select bind:value={pageSize}>
      {#each PAGE_SIZES as size (size)}
        <option value={size}>{size}</option>
      {/each}
    </select>
  </label>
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
    align-items: center;
    gap: 16px;
  }

  .size-field {
    display: flex;
    align-items: center;
    gap: 8px;

    .label {
      font-size: 11px;
      color: $color-text-dim;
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
