<script lang="ts">
  import { untrack } from 'svelte';
  import type { JobOptionProps } from '../registry';

  let { initial, onChange }: JobOptionProps = $props();

  const MAX_DISTANCE = 7;
  const initialOptions = untrack(() => initial ?? {});

  let autoMerge = $state(initialOptions.autoMerge !== false);
  let autoMergeDistance = $state(
    typeof initialOptions.autoMergeDistance === 'number' ? initialOptions.autoMergeDistance : 2,
  );
  let reviewDistance = $state(
    typeof initialOptions.reviewDistance === 'number' ? initialOptions.reviewDistance : 6,
  );

  const isDistance = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_DISTANCE;
  const rangeError = $derived(
    !isDistance(autoMergeDistance) || !isDistance(reviewDistance)
      ? `Each distance must be a whole number from 0 to ${MAX_DISTANCE}.`
      : null,
  );
  const orderError = $derived(
    rangeError === null && autoMerge && reviewDistance < autoMergeDistance
      ? 'Review distance must not be less than merge distance.'
      : null,
  );

  $effect(() => {
    if (rangeError !== null || orderError !== null) {
      onChange(null);
      return;
    }
    onChange({ autoMerge, autoMergeDistance, reviewDistance });
  });
</script>

<div class="fields">
  <label class="check">
    <input type="checkbox" bind:checked={autoMerge} />
    <span>Merge automatically</span>
  </label>
  <label>
    <span class="label">Merge at distance (0 to {MAX_DISTANCE})</span>
    <input
      type="number"
      min="0"
      max={MAX_DISTANCE}
      disabled={!autoMerge}
      bind:value={autoMergeDistance}
      aria-label="Merge at distance"
    />
  </label>
  <label>
    <span class="label">Review up to distance (0 to {MAX_DISTANCE})</span>
    <input
      type="number"
      min="0"
      max={MAX_DISTANCE}
      bind:value={reviewDistance}
      aria-label="Review up to distance"
    />
  </label>
  {#if rangeError}
    <p class="error" role="alert">{rangeError}</p>
  {/if}
  {#if orderError}
    <p class="error" role="alert">{orderError}</p>
  {/if}
  <p class="hint">
    {#if autoMerge}
      A lower distance means a closer match. The job merges images at or below the first distance.
      It lists images up to the second distance for review.
    {:else}
      A lower distance means a closer match. The job merges nothing. It lists all images up to the
      review distance for review.
    {/if}
  </p>
</div>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .fields {
    display: flex;
    flex-direction: column;
    gap: $space-3;
    width: 100%;
  }

  label {
    display: flex;
    flex-direction: column;
    gap: $space-1;
  }

  label.check {
    flex-direction: row;
    align-items: center;
    gap: $space-2;
    font-size: 13px;
    color: $color-text-strong;
  }

  .label {
    font-size: 11px;
    color: $color-text-dim;
  }

  input[type='number'] {
    width: 100%;
    max-width: 160px;
    padding: 8px 10px;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    font-family: inherit;

    &:disabled {
      opacity: 0.5;
    }
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .hint {
    margin: 0;
    font-size: 11px;
    color: $color-text-dim;
  }
</style>
