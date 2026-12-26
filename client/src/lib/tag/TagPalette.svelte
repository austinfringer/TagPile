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
    loading?: boolean;
    error?: string | null;
    counts?: TagCounts | null;
    countsLabel?: string;
    canCreate?: boolean;
    openCategoryOnClick?: boolean;
    debounceMs?: number;
    onTagClick: (tag: TagGraphNode, event: MouseEvent | KeyboardEvent) => void;
    onQuickTag?: () => void;
    markOf?: (tag: TagGraphNode) => 'included' | 'excluded' | undefined;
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
