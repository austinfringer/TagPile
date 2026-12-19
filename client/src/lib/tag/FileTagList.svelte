<script lang="ts">
  /** The tags on one file, grouped by category (see `fileTags.ts`). It shows what tags the
   *  file has; it does not search or browse. The Tag page inspector, the file page, and the
   *  viewer info panel use it. */
  import TagChip from '../TagChip.svelte';
  import { fileValueText } from '../format';
  import { tagColorSpec, DEFAULT_TAG_COLOR } from '../tagColors';
  import { buildIndex, type TagGraphIndex } from '../tagGraph/model';
  import { createTagGraphLoader } from '../tagGraph/tagBrowserData.svelte';
  import { groupFileTags, otherValuesOf, tagValuesOf } from './fileTags';
  import type { FileInstance, TagSummary } from '../api';

  let {
    instances,
    fileId,
    tagInfo,
    index,
    libraryId = null,
    onTagClick,
  }: {
    instances: readonly FileInstance[];
    /** The file that has the tags. The chips get the file context menu entries. */
    fileId: number;
    tagInfo: ReadonlyMap<number, TagSummary>;
    /** The tag graph of the library. Omit it to load the graph of `libraryId`. */
    index?: TagGraphIndex | null;
    libraryId?: number | null;
    /** Called when the user clicks a tag. Omit it for chips with no click action. */
    onTagClick?: (tag: { tagId: number; name: string }) => void;
  } = $props();

  const loader = createTagGraphLoader({
    libraryId: () => (index === undefined ? libraryId : null),
  });
  const graphIndex = $derived(
    index !== undefined ? index : loader.graph ? buildIndex(loader.graph) : null,
  );

  const groups = $derived(groupFileTags(instances, graphIndex, tagInfo));

  function chipOf(tagId: number): { name: string; color: string | null } {
    const node = graphIndex?.nodes.get(tagId);
    const info = tagInfo.get(tagId);
    return {
      name: node?.name ?? info?.name ?? `#${tagId}`,
      color: node?.color ?? info?.color ?? null,
    };
  }

  function specOf(color: string | null): string {
    const spec = tagColorSpec(color ?? DEFAULT_TAG_COLOR);
    return `background-color: ${spec.fill}; border-color: ${spec.border}; color: ${spec.text};`;
  }

  const click = (tagId: number, name: string) =>
    onTagClick ? () => onTagClick({ tagId, name }) : undefined;
</script>

<div class="file-tags">
  {#each groups as group (group.key)}
    <section class="category" aria-label={group.path.join(' / ')}>
      <h3>
        {#each group.path as segment, i (i)}
          {#if i > 0}<span class="separator">/</span>{/if}
          <span class:ancestor={i < group.path.length - 1}>{segment}</span>
        {/each}
      </h3>
      {#each group.valued as inst (inst.tagId)}
        {@const chips = tagValuesOf(inst.values)}
        <div
          class="tag-value"
          style={specOf(inst.color)}
          data-context="tag"
          data-tag-id={inst.tagId}
          data-tag-name={inst.name}
          data-attached-file={fileId}
          data-exemplar={inst.exemplar ?? undefined}
        >
          {#if onTagClick}
            <button type="button" class="tag-value-name" onclick={click(inst.tagId, inst.name)}>
              {inst.name}{#if inst.exemplar}<span class="exemplar-badge" aria-hidden="true">
                  {inst.exemplar === 'positive' ? '★' : '⊘'}
                </span>{/if}
            </button>
          {:else}
            <span class="tag-value-name">
              {inst.name}{#if inst.exemplar}<span class="exemplar-badge" aria-hidden="true">
                  {inst.exemplar === 'positive' ? '★' : '⊘'}
                </span>{/if}
            </span>
          {/if}
          <span class="tag-value-values">
            {#each otherValuesOf(inst.values) as value (value.valueId)}
              <p>{fileValueText(value)}</p>
            {/each}
            {#if chips.length > 0}
              <span class="chips">
                {#each chips as chip (chip.valueId)}
                  {@const ref = chipOf(chip.tagId)}
                  <TagChip
                    name={ref.name}
                    color={ref.color}
                    tagId={chip.tagId}
                    attachedFileId={fileId}
                    onclick={click(chip.tagId, ref.name)}
                  />
                {/each}
              </span>
            {/if}
          </span>
        </div>
      {/each}
      {#if group.plain.length > 0}
        <div class="chips">
          {#each group.plain as inst (inst.tagId)}
            <TagChip
              name={inst.name}
              color={inst.color}
              tagId={inst.tagId}
              attachedFileId={fileId}
              exemplar={inst.exemplar}
              onclick={click(inst.tagId, inst.name)}
            />
          {/each}
        </div>
      {/if}
    </section>
  {/each}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .file-tags {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .category h3 {
    margin: 0 0 5px;
    font-size: 12px;
    font-weight: 600;
    color: white;
  }

  .ancestor,
  .separator {
    font-weight: 500;
    color: $color-text-dim;
  }

  .separator {
    margin: 0 3px;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    align-items: center;
  }

  .tag-value {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 20px;
    padding: 4px;
    margin-bottom: 5px;
    border: 1px solid transparent;
    border-radius: 2px;
  }

  .exemplar-badge {
    margin-left: 3px;
    font-size: 10px;
    line-height: 1;
  }

  .tag-value-name {
    flex-shrink: 0;
    padding: 0;
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    color: inherit;
    white-space: nowrap;
    background: none;
    border: 0;
  }

  button.tag-value-name {
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }
  }

  .tag-value-values {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 5px;
    font-size: 10px;
    font-weight: 500;

    p {
      margin: 0;
      overflow-wrap: break-word;
    }
  }
</style>
