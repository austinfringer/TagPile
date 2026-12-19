<script lang="ts">
  import Button from '../Button.svelte';
  import Icon from '../Icon.svelte';
  import { neighborhood, overview, type TagGraphIndex } from './model';
  import TagGraphView from './TagGraphView.svelte';

  /** The full tag graph in a modal. The Manage tags page shows a small copy of it. */
  let {
    index,
    selectedId,
    focusId = $bindable(),
    depth = $bindable(),
    showComponents = $bindable(),
    showRelated = $bindable(),
    matches = null,
    canEdit,
    onSelect,
    onLink,
    onClose,
  }: {
    index: TagGraphIndex;
    selectedId: number | null;
    /** The graph shows the tags around this tag. `null` shows all relationships. */
    focusId: number | null;
    depth: number;
    showComponents: boolean;
    showRelated: boolean;
    matches?: ReadonlySet<number> | null;
    canEdit: boolean;
    onSelect: (tagId: number) => void;
    onLink: (sourceId: number, targetId: number, x: number, y: number) => void;
    onClose: () => void;
  } = $props();

  const OVERVIEW_CAP = 150;
  const ALL_LEVELS = 99;

  const focus = $derived(focusId !== null && index.nodes.has(focusId) ? focusId : null);
  const shown = $derived(
    focus !== null
      ? { ids: neighborhood(index, focus, depth, showComponents, showRelated), hidden: 0 }
      : overview(index, OVERVIEW_CAP, showComponents, showRelated),
  );
  const nameOf = (id: number) => index.nodes.get(id)?.name ?? `#${id}`;

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !event.defaultPrevented) onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="overlay" role="presentation" onclick={onClose}></div>
<div class="modal" role="dialog" aria-modal="true" aria-label="Tag relationships graph">
  <div class="toolbar">
    {#if focus !== null}
      <span class="scope">Around <strong>{nameOf(focus)}</strong></span>
      <label>
        <span>Child levels</span>
        <select bind:value={depth}>
          <option value={1}>1</option>
          <option value={2}>2</option>
          <option value={3}>3</option>
          <option value={ALL_LEVELS}>All</option>
        </select>
      </label>
      <Button label="Show all tags" onclick={() => (focusId = null)} />
    {:else}
      <span class="scope">
        All relationships
        {#if shown.hidden > 0}
          <span class="dim">
            · {shown.hidden} tags not drawn. Double-click a tag to see its relationships.
          </span>
        {/if}
      </span>
    {/if}
    <label class="push">
      <input type="checkbox" bind:checked={showComponents} />
      <span>Components</span>
    </label>
    <label>
      <input type="checkbox" bind:checked={showRelated} />
      <span>Links</span>
    </label>
    <button type="button" class="close" aria-label="Close graph" title="Close" onclick={onClose}>
      <Icon name="x-mark" size={16} />
    </button>
  </div>
  <TagGraphView
    {index}
    ids={shown.ids}
    {selectedId}
    focusId={focus}
    {matches}
    {showComponents}
    {showRelated}
    {canEdit}
    {onSelect}
    onFocus={(id) => {
      focusId = id;
      onSelect(id);
    }}
    {onLink}
  />
  <p class="hint">
    Click a tag to open it. Double-click a tag to draw the graph around it.
    {#if canEdit}
      Drag a tag onto a different tag to change their relationship.
    {/if}
    Dotted blue lines are links, such as <code>[[tag]]</code> in a wiki; the arrow points to the linked
    tag, and a line with no arrow links both ways.
  </p>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgb(0 0 0 / 60%);
  }

  .modal {
    position: fixed;
    inset: 40px;
    z-index: 81;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: $color-shell-bg;
    border: 1px solid $color-border;
    border-radius: 2px;
    box-shadow: 0 12px 40px rgb(0 0 0 / 60%);
  }

  .toolbar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 16px;
    min-height: 52px;
    padding: 8px 16px;
    font-size: 12px;
    color: $color-text-inactive;
    background: $color-sidebar-bg;

    label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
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

    strong {
      color: $color-text-strong;
    }

    .push {
      margin-left: auto;
    }
  }

  .close {
    display: inline-flex;
    padding: 4px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
    }
  }

  .dim {
    color: $color-text-dim;
  }

  .hint {
    flex-shrink: 0;
    margin: 0;
    padding: 6px 16px;
    font-size: 11px;
    color: $color-text-dim;
    background: $color-sidebar-bg;
  }
</style>
