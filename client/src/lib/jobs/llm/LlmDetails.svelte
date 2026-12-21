<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import Button from '../../Button.svelte';
  import { createTag, fetchTagGraph } from '../../api';
  import { notifyRelationshipChanged } from '../../contextmenu/contextmenu.svelte';
  import { ensurePreviews, previewSource } from '../../previews.svelte';
  import { openInNewTab } from '../../router.svelte';
  import WikiContent from '../../tag/WikiContent.svelte';
  import { buildWikiTagLookup, type WikiTagLookup } from '../../tag/wiki';
  import { showToast } from '../../toast.svelte';
  import type { JobDetailsProps } from '../registry';
  import LlmFileLog from './LlmFileLog.svelte';
  import OutcomePill from './OutcomePill.svelte';
  import { groupByFile, type AppliedEntry, type Exchange } from './exchangeView';

  interface Recommendation {
    name: string;
    description: string;
    count: number;
    files: { fileId: number; path: string }[];
  }

  interface ReviewFile {
    fileId: number;
    path: string;
    entries: AppliedEntry[];
  }

  let { job }: JobDetailsProps = $props();

  const endpoint = $derived(
    job.statusData?.endpoint as { baseUrl: string; model: string } | undefined,
  );
  const tools = $derived(job.statusData?.tools);
  const exchanges = $derived(
    Array.isArray(job.statusData?.exchanges) ? (job.statusData.exchanges as Exchange[]) : [],
  );
  const review = $derived(
    Array.isArray(job.statusData?.review) ? (job.statusData.review as ReviewFile[]) : [],
  );
  const filesToReview = $derived(
    typeof job.statusData?.filesToReview === 'number' ? job.statusData.filesToReview : 0,
  );

  const recommendations = $derived(
    Array.isArray(job.statusData?.recommendations)
      ? (job.statusData.recommendations as Recommendation[])
      : [],
  );
  const tagsRecommended = $derived(
    typeof job.statusData?.tagsRecommended === 'number'
      ? job.statusData.tagsRecommended
      : recommendations.length,
  );
  const libraryId = $derived(
    typeof (job.options as { libraryId?: unknown } | null)?.libraryId === 'number'
      ? ((job.options as { libraryId: number }).libraryId as number)
      : null,
  );

  /** When a filter is on, the request log shows only the entries that a filter accepts, and
   *  the requests that have them. */
  let onlyUnsure = $state(false);
  let onlyRecommended = $state(false);
  const isRecommendation = (entry: AppliedEntry) => entry.tool === 'recommend_tag';
  function entryShown(entry: AppliedEntry): boolean {
    if (!onlyUnsure && !onlyRecommended) return true;
    return (onlyUnsure && Boolean(entry.unsure)) || (onlyRecommended && isRecommendation(entry));
  }
  const filtering = $derived(onlyUnsure || onlyRecommended);
  const files = $derived(groupByFile(exchanges));
  const shownFiles = $derived(
    filtering
      ? files.filter((file) => file.turns.some((turn) => turn.applied.some(entryShown)))
      : files,
  );

  //The library tags give the [[links]] of the descriptions their color, and show which
  //recommended names exist now.
  let lookup = $state<WikiTagLookup>(buildWikiTagLookup([]));
  /** Lower-case name or alias to tag id, for each tag of the library. */
  const existing = new SvelteMap<string, number>();
  let loadedFor: number | null = null;
  $effect(() => {
    if (libraryId === null || recommendations.length === 0 || loadedFor === libraryId) return;
    loadedFor = libraryId;
    void loadTags(libraryId);
  });

  async function loadTags(id: number) {
    try {
      const graph = await fetchTagGraph(id);
      const aliases = graph.tags.flatMap((tag) =>
        tag.aliases.map((text) => ({ tagId: tag.tagId, text })),
      );
      lookup = buildWikiTagLookup(graph.tags, aliases);
      for (const tag of graph.tags) existing.set(tag.name.toLowerCase(), tag.tagId);
      for (const alias of aliases) existing.set(alias.text.toLowerCase(), alias.tagId);
    } catch {
      //The list still works: links show without color, and Import reports a conflict.
    }
  }

  let importing = $state<string | null>(null);

  async function importTag(recommendation: Recommendation) {
    if (libraryId === null || importing !== null) return;
    importing = recommendation.name;
    try {
      const detail = await createTag(libraryId, {
        alias: recommendation.name,
        wikiText: recommendation.description,
      });
      existing.set(recommendation.name.toLowerCase(), detail.tag.tag_id);
      showToast(`Imported the tag "${recommendation.name}"`, 'success');
      notifyRelationshipChanged();
      void loadTags(libraryId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not import the tag', 'error');
    } finally {
      importing = null;
    }
  }

  $effect(() =>
    ensurePreviews([
      ...review.map((file) => file.fileId),
      ...exchanges.map((exchange) => exchange.fileId),
    ]),
  );

  const pretty = (value: unknown) => JSON.stringify(value, null, 2);
</script>

{#if endpoint}
  <section class="detail-section">
    <h2>Endpoint</h2>
    <p class="endpoint">{endpoint.baseUrl} / {endpoint.model}</p>
    {#if tools}
      <details>
        <summary>Tool definitions</summary>
        <pre>{pretty(tools)}</pre>
      </details>
    {/if}
  </section>
{/if}

{#if recommendations.length > 0}
  <section class="detail-section recommended" aria-label="Recommended tags">
    <h2>Recommended tags ({tagsRecommended})</h2>
    <p class="dim">
      The model recommends these new tags. Import a tag to add it to the library with the
      description as its wiki.
    </p>
    {#if recommendations.length < tagsRecommended}
      <p class="dim">The list shows the first {recommendations.length} tags.</p>
    {/if}
    <ul class="recommendations">
      {#each recommendations as recommendation (recommendation.name)}
        {@const tagId = existing.get(recommendation.name.toLowerCase())}
        <li aria-label={`Recommended tag ${recommendation.name}`}>
          <div class="recommendation-head">
            <strong>{recommendation.name}</strong>
            <span class="dim">
              {recommendation.count === 1
                ? 'from 1 request'
                : `from ${recommendation.count} requests`}
            </span>
            <span class="action">
              {#if tagId !== undefined}
                <Button label="Open tag" onclick={() => openInNewTab(`/tags/${tagId}`)} />
              {:else if libraryId !== null}
                <Button
                  label={importing === recommendation.name ? 'Importing…' : 'Import'}
                  accent
                  disabled={importing !== null}
                  onclick={() => importTag(recommendation)}
                />
              {/if}
            </span>
          </div>
          <WikiContent text={recommendation.description} {lookup} class="description" />
          <span class="files">
            {#each recommendation.files as file (file.fileId)}
              <button
                type="button"
                class="file-link"
                data-context="file"
                data-file-id={file.fileId}
                data-file-name={file.path}
                onclick={() => openInNewTab(`/files/${file.fileId}`)}
              >
                {file.path}
              </button>
            {/each}
          </span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if filesToReview > 0}
  <section class="detail-section" aria-label="Files to review">
    <h2>Files to review ({filesToReview})</h2>
    <p class="dim">The model marked these tags and values as unsure. They are on the files now.</p>
    {#if review.length < filesToReview}
      <p class="dim">The list shows the first {review.length} files.</p>
    {/if}
    <ul class="review">
      {#each review as file (file.fileId)}
        {@const source = previewSource(file.fileId)}
        <li>
          <button
            type="button"
            class="review-file"
            data-context="file"
            data-file-id={file.fileId}
            data-file-name={file.path}
            onclick={() => openInNewTab(`/files/${file.fileId}`)}
            title="View file"
          >
            <span class="thumb small">
              {#if source}<img src={source} alt="" />{/if}
            </span>
            <span class="review-path">{file.path}</span>
          </button>
          <span class="pills">
            {#each file.entries as entry, j (j)}
              <OutcomePill {entry} withOutcome={false} alwaysUnsure />
            {/each}
          </span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if exchanges.length > 0}
  <section class="detail-section">
    <div class="section-head">
      <h2>Files ({files.length}, latest {exchanges.length} requests)</h2>
      <span class="filters">
        <label class="filter">
          <input type="checkbox" bind:checked={onlyUnsure} />
          Show only unsure tags
        </label>
        <label class="filter">
          <input type="checkbox" bind:checked={onlyRecommended} />
          Show only recommended tags
        </label>
      </span>
    </div>
    {#if shownFiles.length === 0}
      <p class="dim">No request in the log has an entry that the filters show.</p>
    {/if}
    <div class="exchanges">
      {#each shownFiles as log (log.fileId)}
        <LlmFileLog {log} {entryShown} {filtering} />
      {/each}
    </div>
  </section>
{/if}

<style lang="scss">
  @use '../../../styles/variables' as *;

  .detail-section {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    padding: 12px;
    background: $color-sidebar-bg;
    border-radius: 2px;

    h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: $color-text-strong;
    }
  }

  .endpoint,
  .dim {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .exchanges {
    display: flex;
    flex-direction: column;
    gap: $space-2;
  }

  .thumb {
    flex: none;
    width: 64px;
    height: 64px;
    background: $color-chip-bg;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .recommended {
    border-left: 3px solid $color-jobs-accent;
  }

  .recommendations {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;

    li {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      font-size: 13px;
      color: $color-text-strong;
      background: $color-panel-bg;
      border-radius: 2px;
    }

    :global(.description) {
      font-size: 12px;
    }
  }

  .recommendation-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: $space-2;
  }

  .action {
    margin-left: auto;
  }

  .files {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
  }

  .file-link {
    padding: 0;
    font-family: inherit;
    font-size: 11px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;
    word-break: break-all;

    &:hover {
      color: $color-text-strong;
      text-decoration: underline;
    }
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: $space-2;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: $space-2;
  }

  .filter {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: $color-text-dim;
    cursor: pointer;
  }

  .review {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: $space-2;
      padding: 6px;
      background: $color-panel-bg;
      border-radius: 2px;
    }
  }

  .review-file {
    display: flex;
    align-items: center;
    gap: $space-2;
    min-width: 0;
    padding: 0;
    font-family: inherit;
    font-size: 13px;
    color: $color-text-strong;
    text-align: left;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover .review-path {
      text-decoration: underline;
    }
  }

  .review-path {
    word-break: break-all;
  }

  .thumb.small {
    width: 40px;
    height: 40px;
  }

  summary {
    cursor: pointer;
    font-size: 12px;
    color: $color-text-dim;
  }

  pre {
    margin: 4px 0 0;
    padding: 8px;
    max-height: 320px;
    overflow: auto;
    font-size: 11px;
    color: $color-text-strong;
    background: $color-chip-bg;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
