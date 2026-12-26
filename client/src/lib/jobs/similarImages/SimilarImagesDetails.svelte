<script lang="ts">
  import {
    fetchSimilarCandidates,
    mergeCandidate,
    rejectCandidate,
    type SimilarCandidate,
  } from '../../api';
  import { notifyRelationshipChanged } from '../../contextmenu/contextmenu.svelte';
  import Icon from '../../Icon.svelte';
  import FileTile from '../../tag/FileTile.svelte';
  import { showToast } from '../../toast.svelte';
  import type { JobDetailsProps } from '../registry';
  import RapidReview from './RapidReview.svelte';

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
  let rapid = $state(false);

  function closeRapid(changed: boolean) {
    rapid = false;
    if (changed) notifyRelationshipChanged();
    void load(true);
  }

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
      let kept = fileA;
      let gone = fileB;
      if (action === 'merge') {
        const merged = await mergeCandidate(libraryId, fileA.fileId, fileB.fileId);
        if (merged.fileId === fileB.fileId) [kept, gone] = [fileB, fileA];
      } else await rejectCandidate(libraryId, fileA.fileId, fileB.fileId);
      const id = key(candidate);
      candidates = candidates.filter((other) => key(other) !== id);
      total = Math.max(0, total - 1);
      notifyRelationshipChanged();
      showToast(
        action === 'merge'
          ? `Merged ${gone.name} into ${kept.name}`
          : `Marked ${fileA.name} and ${fileB.name} as not similar`,
        'success',
      );
      if (action === 'merge') await load(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The action failed', 'error');
    } finally {
      busy = null;
    }
  }
</script>

<section class="detail-section" aria-label="Similar image candidates">
  <div class="head">
    <h2>Candidates to review</h2>
    {#if libraryId !== null && candidates.length > 0}
      <button
        type="button"
        class="rapid-button"
        title="Rapid review: decide each pair with the arrow keys"
        onclick={() => (rapid = true)}
      >
        <Icon name="bolt" size={16} />
        Rapid review
      </button>
    {/if}
  </div>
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

{#if rapid && libraryId !== null}
  <RapidReview {libraryId} onClose={closeRapid} />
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

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: $space-2;
  }

  .rapid-button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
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
