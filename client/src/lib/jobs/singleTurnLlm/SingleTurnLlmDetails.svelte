<script lang="ts">
  import Pill from '../../Pill.svelte';
  import { ensurePreviews, previewSource } from '../../previews.svelte';
  import { navigate } from '../../router.svelte';
  import type { JobDetailsProps } from '../registry';

  interface AppliedEntry {
    tool?: string | null;
    tag: string | null;
    value: string | null;
    valueType?: 'text' | 'number' | 'tag' | null;
    unsure?: boolean;
    outcome: 'applied' | 'duplicate' | 'ignored-value' | 'invalid';
    reason?: string;
  }

  interface ReviewFile {
    fileId: number;
    path: string;
    entries: AppliedEntry[];
  }

  interface Exchange {
    fileId: number;
    path: string;
    durationMs: number;
    request: { messages: unknown[] };
    response?: {
      status: number;
      content: string | null;
      reasoning_content?: string;
      tool_calls: unknown[];
      finish_reason: string | null;
      usage: unknown;
    };
    error?: string;
    applied: AppliedEntry[];
    note?: string;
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

  /** When true, the request log shows only unsure entries and the requests that have them. */
  let onlyUnsure = $state(false);
  const shownExchanges = $derived(
    onlyUnsure
      ? exchanges.filter((exchange) => exchange.applied.some((entry) => entry.unsure))
      : exchanges,
  );

  $effect(() =>
    ensurePreviews([
      ...review.map((file) => file.fileId),
      ...exchanges.map((exchange) => exchange.fileId),
    ]),
  );

  const pretty = (value: unknown) => JSON.stringify(value, null, 2);

  function pillLabel(entry: AppliedEntry, withOutcome = true): string {
    const name = entry.tag ?? 'Unknown tag';
    const type = entry.valueType && entry.valueType !== 'text' ? ` [${entry.valueType}]` : '';
    const value = entry.value !== null ? `: ${entry.value}${type}` : '';
    const mark = entry.unsure ? '? ' : '';
    return `${mark}${name}${value}${withOutcome ? ` (${entry.outcome})` : ''}`;
  }

  function entryTitle(entry: AppliedEntry): string {
    const parts = [entry.unsure ? 'The model is not sure' : '', entry.reason ?? ''];
    return parts.filter(Boolean).join('. ');
  }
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
            onclick={() => navigate(`/files/${file.fileId}`)}
            title="View file"
          >
            <span class="thumb small">
              {#if source}<img src={source} alt="" />{/if}
            </span>
            <span class="review-path">{file.path}</span>
          </button>
          <span class="pills">
            {#each file.entries as entry, j (j)}
              <span class="outcome unsure" title={entryTitle(entry)}>
                <Pill label={pillLabel(entry, false)} />
              </span>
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
      <h2>Requests (latest {exchanges.length})</h2>
      <label class="filter">
        <input type="checkbox" bind:checked={onlyUnsure} />
        Show only unsure tags
      </label>
    </div>
    {#if shownExchanges.length === 0}
      <p class="dim">No request in the log has an unsure tag.</p>
    {/if}
    <div class="exchanges">
      {#each shownExchanges as exchange, i (i)}
        {@const source = previewSource(exchange.fileId)}
        <article class="exchange" aria-label={`Request for ${exchange.path}`}>
          <header>
            <div class="thumb">
              {#if source}<img src={source} alt="" />{/if}
            </div>
            <div class="title">
              <strong>{exchange.path}</strong>
              <span class="dim">{exchange.durationMs} ms</span>
            </div>
          </header>
          {#if exchange.applied.length > 0}
            <div class="pills">
              {#each exchange.applied as entry, j (j)}
                {#if !onlyUnsure || entry.unsure}
                  <span
                    class="outcome {entry.outcome}"
                    class:unsure={entry.unsure}
                    title={entryTitle(entry)}
                  >
                    <Pill label={pillLabel(entry)} />
                  </span>
                {/if}
              {/each}
            </div>
          {/if}
          {#if exchange.note}
            <p class="dim">{exchange.note}</p>
          {/if}
          {#if exchange.error}
            <p class="error" role="alert">{exchange.error}</p>
          {/if}
          <details>
            <summary>Sent</summary>
            <pre>{pretty(exchange.request.messages)}</pre>
          </details>
          {#if exchange.response}
            <details>
              <summary>Returned</summary>
              {#if exchange.response.content}
                <h3>Content</h3>
                <pre>{exchange.response.content}</pre>
              {/if}
              {#if exchange.response.reasoning_content}
                <h3>Reasoning</h3>
                <pre>{exchange.response.reasoning_content}</pre>
              {/if}
              <h3>Tool calls</h3>
              <pre>{pretty(exchange.response.tool_calls)}</pre>
              <h3>Usage</h3>
              <pre>{pretty({
                  status: exchange.response.status,
                  finish_reason: exchange.response.finish_reason,
                  usage: exchange.response.usage,
                })}</pre>
            </details>
          {/if}
        </article>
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

  .exchange {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    padding: 10px;
    background: $color-panel-bg;
    border-radius: 2px;

    header {
      display: flex;
      gap: $space-2;
      align-items: center;
    }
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

  .title {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 13px;
    color: $color-text-strong;
    word-break: break-all;
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .outcome {
    display: inline-flex;
    border-radius: 999px;
  }

  .outcome.unsure {
    outline: 1px dashed $color-jobs-accent;
    outline-offset: 1px;
  }

  .outcome.invalid {
    opacity: 0.6;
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

  .outcome.duplicate {
    opacity: 0.8;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  summary {
    cursor: pointer;
    font-size: 12px;
    color: $color-text-dim;
  }

  h3 {
    margin: 8px 0 2px;
    font-size: 11px;
    font-weight: 500;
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
