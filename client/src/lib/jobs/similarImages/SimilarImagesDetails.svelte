<script lang="ts">
  import {
    fetchSimilarCandidates,
    mergeCandidate,
    rejectCandidate,
    type SimilarCandidate,
  } from '../../api';
  import { notifyRelationshipChanged } from '../../contextmenu/contextmenu.svelte';
  import FileTile from '../../tag/FileTile.svelte';
  import { showToast } from '../../toast.svelte';
  import type { JobDetailsProps } from '../registry';

  let { job }: JobDetailsProps = $props();

  const PAGE_SIZE = 50;

  const libraryId = $derived(
    typeof (job.options as { libraryId?: unknown } | null)?.libraryId === 'number'
      ? (job.options as { libraryId: number }).libraryId
      : null,
  );

  let candidates = $state<SimilarCandidate[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let loadError = $state<string | null>(null);
  let busy = $state<string | null>(null);

  const key = (candidate: SimilarCandidate) =>
    `${candidate.fileA.fileId}-${candidate.fileB.fileId}`;

  async function load(reset: boolean) {
    if (libraryId === null) return;
    loading = true;
    loadError = null;
    try {
      const page = await fetchSimilarCandidates(
        libraryId,
        PAGE_SIZE,
        reset ? 0 : candidates.length,
      );
      total = page.total;
      candidates = reset ? page.candidates : [...candidates, ...page.candidates];
    } catch (error) {
      loadError = error instanceof Error ? error.message : 'Could not load candidates';
    } finally {
      loading = false;
    }
  }

  //Reload when the job or its library changes, and when the job finishes (new candidates).
  $effect(() => {
    void job.id;
    void job.status;
    void libraryId;
    load(true);
  });

  async function act(candidate: SimilarCandidate, action: 'merge' | 'reject') {
    if (libraryId === null || busy !== null) return;
    busy = key(candidate);
    try {
      const { fileA, fileB } = candidate;
      if (action === 'merge') await mergeCandidate(libraryId, fileA.fileId, fileB.fileId);
      else await rejectCandidate(libraryId, fileA.fileId, fileB.fileId);
      const id = key(candidate);
      candidates = candidates.filter((other) => key(other) !== id);
      total = Math.max(0, total - 1);
      notifyRelationshipChanged();
      showToast(
        action === 'merge'
          ? `Merged ${fileB.name} into ${fileA.name}`
          : `Marked ${fileA.name} and ${fileB.name} as not similar`,
        'success',
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The action failed', 'error');
    } finally {
      busy = null;
    }
  }
</script>

<section class="detail-section" aria-label="Similar image candidates">
  <h2>Candidates to review</h2>
  {#if libraryId === null}
    <p class="dim">This job has no library.</p>
  {:else if loadError}
    <p class="error" role="alert">{loadError}</p>
  {:else if !loading && candidates.length === 0}
    <p class="dim">No candidates to review.</p>
  {:else}
    <p class="dim">{total} pending</p>
  {/if}

  <ul class="candidates">
    {#each candidates as candidate (key(candidate))}
      <li aria-label={`Candidate ${candidate.fileA.name} and ${candidate.fileB.name}`}>
        <FileTile file={candidate.fileA} size="small" />
        <FileTile file={candidate.fileB} size="small" />
        <div class="info">
          <span class="names">{candidate.fileA.name} / {candidate.fileB.name}</span>
          <span class="dim">Distance {candidate.distance}</span>
        </div>
        <div class="actions">
          <button type="button" disabled={busy !== null} onclick={() => act(candidate, 'merge')}>
            Merge
          </button>
          <button type="button" disabled={busy !== null} onclick={() => act(candidate, 'reject')}>
            Not similar
          </button>
        </div>
      </li>
    {/each}
  </ul>

  {#if candidates.length < total}
    <button type="button" class="more" disabled={loading} onclick={() => load(false)}>
      Load more
    </button>
  {/if}
</section>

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

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .candidates {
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

  .info {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 120px;
    font-size: 12px;
    color: $color-text-strong;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    gap: $space-2;
  }

  button:not(:global(.tile)) {
    padding: 6px 10px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }

  .more {
    align-self: flex-start;
  }
</style>
