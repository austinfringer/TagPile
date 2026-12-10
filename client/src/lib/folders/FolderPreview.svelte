<script lang="ts">
  import Icon from '../Icon.svelte';
  import { ensurePreviews, previewPending, previewSource } from '../previews.svelte';
  import { pickPreviews } from './path';

  let {
    previewFileIds,
    pinned,
    iconSize = 48,
  }: {
    previewFileIds: number[];
    /** True when the ids are pinned: more than 4 give a random 4. */
    pinned: boolean;
    iconSize?: number;
  } = $props();

  const ids = $derived(pickPreviews(previewFileIds, pinned));
  /** The loaded previews fill the first slots, so a file with no preview leaves no gap. */
  const sources = $derived(ids.map((id) => previewSource(id)).filter((src) => src !== null));
  /** No file has a preview: every answer is in, and none has one. */
  const none = $derived(sources.length === 0 && ids.every((id) => !previewPending(id)));

  $effect(() => ensurePreviews(ids));
</script>

<span class="preview">
  {#if ids.length === 0 || none}
    <span class="empty"><Icon name="folder" size={iconSize} /></span>
  {:else}
    <span class="quad" data-testid="folder-previews">
      {#each [0, 1, 2, 3] as slot (slot)}
        <span class="slot">
          {#if sources[slot]}<img src={sources[slot]} alt="" />{/if}
        </span>
      {/each}
    </span>
  {/if}
</span>

<style lang="scss">
  @use '../../styles/variables' as *;

  .preview {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    aspect-ratio: 1 / 1;
    background: $color-panel-bg;
  }

  .empty {
    color: $color-text-dim;
  }

  .quad {
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 2px;
    width: 100%;
    height: 100%;
  }

  .slot {
    display: block;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .slot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
