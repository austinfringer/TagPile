<script lang="ts">
  import { previewSource } from '../../previews.svelte';
  import { openInNewTab } from '../../router.svelte';
  import VerdictPill from './VerdictPill.svelte';
  import {
    VERDICT_LABELS,
    fileSummary,
    formatProbability,
    sortedEntries,
    type DecisionFileLog,
  } from './view';

  let { log }: { log: DecisionFileLog } = $props();

  const source = $derived(previewSource(log.fileId));
  const entries = $derived(sortedEntries(log.entries));
  /** The closed row shows the applied and uncertain tags; the table shows every tag. */
  const shown = $derived(
    entries.filter((entry) => entry.verdict === 'applied' || entry.verdict === 'uncertain'),
  );
  const others = $derived(entries.length - shown.length);
</script>

<details class="file" aria-label={`Answers for ${log.path}`}>
  <summary>
    <span class="thumb">
      {#if source}<img src={source} alt="" />{/if}
    </span>
    <span class="title">
      <strong>{log.path}</strong>
      <span class="dim" class:has-error={Boolean(log.error)}>{fileSummary(log)}</span>
      {#if entries.length > 0}
        <span class="pills" aria-label={`Verdicts for ${log.path}`}>
          {#each shown as entry (entry.tagId)}
            <VerdictPill {entry} />
          {/each}
          {#if others > 0}
            <span class="dim">+{others} not applied</span>
          {/if}
        </span>
      {/if}
    </span>
    <button
      type="button"
      class="open-file"
      data-context="file"
      data-file-id={log.fileId}
      data-file-name={log.path}
      onclick={(event) => {
        event.preventDefault();
        openInNewTab(`/files/${log.fileId}`);
      }}
    >
      View file
    </button>
  </summary>
  <div class="body">
    {#if log.error}
      <p class="error">{log.error}</p>
    {/if}
    {#if log.note}
      <p class="dim">{log.note}</p>
    {/if}
    {#if entries.length > 0}
      <table class="answers" aria-label={`Answer table for ${log.path}`}>
        <thead>
          <tr>
            <th scope="col">Tag</th>
            <th scope="col">Verdict</th>
            <th class="number" scope="col">Probability</th>
          </tr>
        </thead>
        <tbody>
          {#each entries as entry (entry.tagId)}
            <tr class={entry.verdict}>
              <td>{entry.tag}</td>
              <td title={entry.reason}>{VERDICT_LABELS[entry.verdict]}</td>
              <td class="number">{formatProbability(entry.probability)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if log.skipped.length > 0}
      <p class="dim">Not asked, already on the file: {log.skipped.join(', ')}</p>
    {/if}
    {#if log.state.length > 0}
      <details>
        <summary>State sent after the instructions</summary>
        <pre>{log.state.join('\n\n')}</pre>
      </details>
    {/if}
    {#if log.usage}
      <details>
        <summary>Usage</summary>
        <pre>{JSON.stringify(log.usage, null, 2)}</pre>
      </details>
    {/if}
  </div>
</details>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .file {
    padding: 8px 10px;
    background: $color-panel-bg;
    border-radius: 2px;

    > summary {
      display: flex;
      align-items: center;
      gap: $space-2;
      cursor: pointer;
    }
  }

  .thumb {
    flex: none;
    width: 48px;
    height: 48px;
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
    flex: 1;
    min-width: 0;
    font-size: 13px;
    color: $color-text-strong;
    word-break: break-all;
  }

  .dim {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-top: 4px;
    word-break: normal;
  }

  .has-error,
  .error {
    color: $color-error;
  }

  .error {
    margin: 0;
    font-size: 12px;
  }

  .open-file {
    flex: none;
    padding: 0;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
      text-decoration: underline;
    }
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    margin-top: $space-2;
  }

  .answers {
    width: 100%;
    max-width: 560px;
    border-collapse: collapse;
    font-size: 12px;
    color: $color-text-strong;
    text-align: left;

    th,
    td {
      padding: 4px 8px;
      border-bottom: 1px solid $color-chip-bg;
    }

    th {
      font-weight: 500;
      color: $color-text-dim;
    }

    .number {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }

    .applied td:nth-child(2) {
      color: $color-ok;
    }

    .uncertain td:nth-child(2) {
      color: $color-jobs-accent;
    }

    .rejected,
    .refused,
    .invalid {
      color: $color-text-dim;
    }
  }

  details summary {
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
