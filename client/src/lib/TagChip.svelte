<script lang="ts">
  import type { ExemplarPolarity } from './api';
  import { tagColorSpec } from './tagColors';

  let {
    name,
    color = null,
    onclick,
    disabled = false,
    mark,
    tagId,
    attachedFileId,
    exemplar,
  }: {
    name: string;
    color?: string | null;
    onclick?: (event: MouseEvent) => void;
    disabled?: boolean;
    /** Marks a chip whose tag is in the search query: `included` gets an outline, `excluded`
     *  an outline and struck-through text. */
    mark?: 'included' | 'excluded';
    /** Marks the chip as a context-menu target for this tag. Omit to opt out. */
    tagId?: number;
    /** Set when the tag is attached to a file (inspector, file page): the context menu
     *  gains Add Value / Edit Relationship for this file. */
    attachedFileId?: number | null;
    /** The file in `attachedFileId` is an example (`positive`) or a non-example
     *  (`negative`) of this tag. */
    exemplar?: ExemplarPolarity | null;
  } = $props();

  const spec = $derived(tagColorSpec(color));
  const title = $derived(
    exemplar === 'positive'
      ? `${name} (exemplar)`
      : exemplar === 'negative'
        ? `${name} (non-example)`
        : name,
  );
</script>

{#if onclick}
  <button
    type="button"
    class="tag-chip"
    class:included={mark === 'included'}
    class:excluded={mark === 'excluded'}
    aria-pressed={mark === 'included' ? true : mark === 'excluded' ? 'mixed' : undefined}
    style:background-color={spec.fill}
    style:border-color={spec.border}
    style:color={spec.text}
    {title}
    data-context={tagId === undefined ? undefined : 'tag'}
    data-tag-id={tagId}
    data-tag-name={tagId === undefined ? undefined : name}
    data-attached-file={attachedFileId ?? undefined}
    data-exemplar={exemplar ?? undefined}
    {disabled}
    {onclick}
  >
    {name}{#if exemplar}<span
        class="exemplar-badge"
        class:negative={exemplar === 'negative'}
        aria-hidden="true"
      >
        {exemplar === 'positive' ? '★' : '⊘'}
      </span>{/if}
  </button>
{:else}
  <span
    class="tag-chip"
    class:included={mark === 'included'}
    class:excluded={mark === 'excluded'}
    style:background-color={spec.fill}
    style:border-color={spec.border}
    style:color={spec.text}
    {title}
    data-context={tagId === undefined ? undefined : 'tag'}
    data-tag-id={tagId}
    data-tag-name={tagId === undefined ? undefined : name}
    data-attached-file={attachedFileId ?? undefined}
    data-exemplar={exemplar ?? undefined}
  >
    {name}{#if exemplar}<span
        class="exemplar-badge"
        class:negative={exemplar === 'negative'}
        aria-hidden="true"
      >
        {exemplar === 'positive' ? '★' : '⊘'}
      </span>{/if}
  </span>
{/if}

<style lang="scss">
  .tag-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 20px;
    padding: 0 4px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    border: 1px solid transparent;
    border-radius: 2px;
  }

  .exemplar-badge {
    margin-left: 3px;
    font-size: 10px;
    line-height: 1;
  }

  .tag-chip {
    &.included,
    &.excluded {
      outline: 2px solid white;
      outline-offset: 1px;
    }

    &.excluded {
      text-decoration: line-through;
      outline-style: dashed;
    }
  }

  button.tag-chip {
    cursor: pointer;

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }
</style>
