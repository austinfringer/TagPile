<script lang="ts">
  import type { TagCounts, TagGraphNode } from '../api';
  import TagBrowser from '../tagGraph/TagBrowser.svelte';
  import type { TagGraphIndex } from '../tagGraph/model';

  let {
    index,
    loading = false,
    error = null,
    counts,
    countsLabel,
    canCreate = false,
    openCategoryOnClick = false,
    debounceMs,
    onTagClick,
    onQuickTag,
    markOf,
    hint,
  }: {
    index: TagGraphIndex;
    /** True before the tag graph first loads. */
    loading?: boolean;
    error?: string | null;
    /** Tag counts in the current view or selection (see `TagBrowser`). */
    counts?: TagCounts | null;
    countsLabel?: string;
    canCreate?: boolean;
    /** A click on a category shows the tags in it (the Tag page). */
    openCategoryOnClick?: boolean;
    debounceMs?: number;
    onTagClick: (tag: TagGraphNode, event: MouseEvent | KeyboardEvent) => void;
    /** Opens the quick tag dialog. Omit to hide the Quick tag button (the Browse page). */
    onQuickTag?: () => void;
    /** Returns the mark of a tag that is in the search query (the Browse page). */
    markOf?: (tag: TagGraphNode) => 'included' | 'excluded' | undefined;
    /** A short instruction below the tag list. */
    hint?: string;
  } = $props();
</script>

<aside class="palette" aria-label="Tag browser">
  {#if error}
    <p class="message error">{error}</p>
  {:else if loading}
    <p class="message">Loading tags…</p>
  {:else}
    <TagBrowser
      {index}
      {counts}
      {countsLabel}
      {markOf}
      {onTagClick}
      {openCategoryOnClick}
      {debounceMs}
    >
      {#snippet footer()}
        {#if hint}
          <p class="hint">{hint}</p>
        {/if}
      {/snippet}
    </TagBrowser>
  {/if}

  {#if onQuickTag}
    <button
      type="button"
      class="quick-tag"
      disabled={!canCreate}
      title={canCreate ? undefined : 'Your role cannot create tags'}
      onclick={onQuickTag}
    >
      Quick tag
    </button>
  {/if}
</aside>

<style lang="scss">
  @use '../../styles/variables' as *;

  .palette {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex-shrink: 0;
    width: 260px;
    height: 100%;
    padding: 12px;
    background: $color-sidebar-bg;
  }

  .message {
    flex: 1;
    margin: 0;
    padding: 4px;
    font-size: 12px;
    color: $color-text-dim;

    &.error {
      color: $color-error;
    }
  }

  .hint {
    flex-shrink: 0;
    margin: 0;
    padding: 0 4px;
    font-size: 11px;
    color: $color-text-dim;
  }

  .quick-tag {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    height: 32px;
    padding: 8px 10px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover:not(:disabled) {
      background: $color-border;
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }
</style>
