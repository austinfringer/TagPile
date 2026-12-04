<script lang="ts">
  import Pill from '../../Pill.svelte';
  import { ensurePreviews, previewSource } from '../../previews.svelte';
  import type { JobDetailsProps } from '../registry';

  interface AppliedEntry {
    tag: string | null;
    value: string | null;
    outcome: 'applied' | 'duplicate' | 'ignored-value' | 'invalid';
    reason?: string;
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

  $effect(() => {
    ensurePreviews(exchanges.map((exchange) => exchange.fileId));
  });

  const pretty = (value: unknown) => JSON.stringify(value, null, 2);

  function pillLabel(entry: AppliedEntry): string {
    const name = entry.tag ?? 'Unknown tag';
    const value = entry.value !== null ? `: ${entry.value}` : '';
    return `${name}${value} (${entry.outcome})`;
  }
</script>

{#if endpoint}
  <section class="detail-section">
    <h2>Endpoint</h2>
    <p class="endpoint">{endpoint.baseUrl} / {endpoint.model}</p>
    {#if tools}
      <details>
        <summary>Tool definition</summary>
        <pre>{pretty(tools)}</pre>
      </details>
    {/if}
  </section>
{/if}

{#if exchanges.length > 0}
  <section class="detail-section">
    <h2>Requests (latest {exchanges.length})</h2>
    <div class="exchanges">
      {#each exchanges as exchange, i (i)}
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
                <span class="outcome {entry.outcome}" title={entry.reason ?? ''}>
                  <Pill label={pillLabel(entry)} />
                </span>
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

  .outcome.invalid {
    opacity: 0.6;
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
