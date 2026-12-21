<script lang="ts">
  import { ensurePreviews, previewSource } from '../../previews.svelte';
  import { openInNewTab } from '../../router.svelte';
  import type { JobStatusData } from '../../api';
  import type { JobDetailsProps } from '../registry';
  import DecisionFileLog from './DecisionFileLog.svelte';
  import VerdictPill from './VerdictPill.svelte';
  import {
    formatProbability,
    type DecisionFileLog as FileLog,
    type DecisionReviewFile,
  } from './view';

  let { job }: JobDetailsProps = $props();

  const data = $derived<Partial<JobStatusData>>(job.statusData ?? {});
  const endpoint = $derived(data.endpoint as { baseUrl: string; model: string } | undefined);
  const thresholds = $derived(data.thresholds as { apply: number; uncertain: number } | undefined);
  const instructions = $derived(typeof data.instructions === 'string' ? data.instructions : '');
  const questions = $derived(
    Array.isArray(data.questions)
      ? (data.questions as { tagId: number; name: string; text: string }[])
      : [],
  );
  const files = $derived(Array.isArray(data.files) ? (data.files as FileLog[]) : []);
  const review = $derived(Array.isArray(data.review) ? (data.review as DecisionReviewFile[]) : []);
  const filesToReview = $derived(
    typeof data.filesToReview === 'number' ? data.filesToReview : review.length,
  );

  let onlyUncertain = $state(false);
  //The newest file first.
  const shownFiles = $derived(
    [...files]
      .reverse()
      .filter(
        (log) => !onlyUncertain || log.entries.some((entry) => entry.verdict === 'uncertain'),
      ),
  );

  $effect(() =>
    ensurePreviews([...review.map((file) => file.fileId), ...files.map((log) => log.fileId)]),
  );
</script>

{#if endpoint}
  <section class="detail-section">
    <h2>Endpoint</h2>
    <p class="dim">{endpoint.baseUrl} / {endpoint.model}</p>
    {#if thresholds}
      <p class="dim">
        Applies a tag at {formatProbability(thresholds.apply)} or more. Lists a file for review at
        {formatProbability(thresholds.uncertain)} or more.
      </p>
    {/if}
    {#if instructions !== ''}
      <details>
        <summary>Instructions</summary>
        <pre>{instructions}</pre>
      </details>
    {/if}
    {#if questions.length > 0}
      <details>
        <summary>Questions ({questions.length})</summary>
        <ul class="questions">
          {#each questions as question (question.tagId)}
            <li><strong>{question.name}</strong> <span class="dim">{question.text}</span></li>
          {/each}
        </ul>
      </details>
    {/if}
  </section>
{/if}

{#if filesToReview > 0}
  <section class="detail-section" aria-label="Files to review">
    <h2>Files to review ({filesToReview})</h2>
    <p class="dim">
      The model is uncertain about these tags. The job did not apply them. Open a file to add a tag
      by hand.
    </p>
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
            <span class="thumb">
              {#if source}<img src={source} alt="" />{/if}
            </span>
            <span class="review-path">{file.path}</span>
          </button>
          <span class="pills">
            {#each file.entries as entry (entry.tagId)}
              <VerdictPill {entry} />
            {/each}
          </span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if files.length > 0}
  <section class="detail-section">
    <div class="section-head">
      <h2>Files (latest {files.length})</h2>
      <label class="filter">
        <input type="checkbox" bind:checked={onlyUncertain} />
        Show only files with uncertain answers
      </label>
    </div>
    {#if shownFiles.length === 0}
      <p class="dim">No file in the log has an uncertain answer.</p>
    {/if}
    <div class="files">
      {#each shownFiles as log (log.fileId)}
        <DecisionFileLog {log} />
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

  .dim {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .files {
    display: flex;
    flex-direction: column;
    gap: $space-2;
  }

  .questions {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 4px 0 0;
    padding: 0;
    font-size: 12px;
    color: $color-text-strong;
    list-style: none;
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

  .thumb {
    flex: none;
    width: 40px;
    height: 40px;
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
