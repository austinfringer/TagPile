<script lang="ts">
  import { fetchExemplars, type Exemplar } from '../api';
  import { relationshipStamp } from '../contextmenu/contextmenu.svelte';
  import { ensurePreviews, previewSource } from '../previews.svelte';
  import { navigate } from '../router.svelte';

  /** A small row of exemplar previews under the wiki. The Exemplars tab edits them. */
  let {
    libraryId,
    tagId,
    onManage,
  }: {
    libraryId: number;
    tagId: number;
    onManage: () => void;
  } = $props();

  let exemplars = $state<Exemplar[] | null>(null);

  $effect(() => {
    const lib = libraryId;
    const tag = tagId;
    void relationshipStamp();
    let cancelled = false;
    fetchExemplars(lib, tag)
      .then((list) => {
        if (!cancelled) exemplars = list;
      })
      .catch(() => {
        // The strip is a preview of the Exemplars tab; that tab shows the error.
        if (!cancelled) exemplars = [];
      });
    return () => {
      cancelled = true;
    };
  });

  const positives = $derived((exemplars ?? []).filter((e) => e.polarity === 'positive'));
  const negatives = $derived((exemplars ?? []).filter((e) => e.polarity === 'negative'));

  $effect(() => ensurePreviews((exemplars ?? []).map((e) => e.fileId)));
</script>

{#snippet thumbs(items: Exemplar[])}
  {#each items as exemplar (exemplar.fileId)}
    {@const src = previewSource(exemplar.fileId)}
    {@const label =
      exemplar.polarity === 'negative' ? `${exemplar.file.name} (non-example)` : exemplar.file.name}
    <button
      type="button"
      class="thumb"
      class:negative={exemplar.polarity === 'negative'}
      class:missing={exemplar.file.missing}
      title={exemplar.description ? `${label}\n${exemplar.description}` : label}
      aria-label={label}
      data-context="file"
      data-file-id={exemplar.fileId}
      data-file-name={exemplar.file.name}
      onclick={() => navigate(`/files/${exemplar.fileId}`)}
    >
      {#if src}
        <img {src} alt="" loading="lazy" />
      {:else}
        <span class="ext">{exemplar.file.extension || '?'}</span>
      {/if}
      {#if exemplar.polarity === 'negative'}
        <span class="badge" aria-hidden="true">⊘</span>
      {/if}
    </button>
  {/each}
{/snippet}

<footer class="exemplar-strip" aria-label="Exemplar files">
  <div class="head">
    <span class="title">Exemplars</span>
    {#if exemplars}
      <span class="meta">
        {positives.length}
        {positives.length === 1 ? 'example' : 'examples'}
        {#if negatives.length > 0}· {negatives.length} not{/if}
      </span>
    {/if}
    <button type="button" class="manage" onclick={onManage}>Manage</button>
  </div>
  {#if exemplars === null}
    <p class="meta">Loading…</p>
  {:else if exemplars.length === 0}
    <p class="meta">
      No exemplar files. Right-click this tag on a file to mark the file as an example.
    </p>
  {:else}
    <div class="row">
      {@render thumbs(positives)}
      {#if positives.length > 0 && negatives.length > 0}
        <span class="divider" aria-hidden="true"></span>
      {/if}
      {@render thumbs(negatives)}
    </div>
  {/if}
</footer>

<style lang="scss">
  @use '../../styles/variables' as *;

  .exemplar-strip {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 6px;
    padding: 8px 14px 10px;
    background: $color-sidebar-bg;
    border-top: 1px solid $color-border;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .title {
    font-size: 11px;
    font-weight: 600;
    color: $color-text-inactive;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .meta {
    margin: 0;
    font-size: 11px;
    color: $color-text-dim;
  }

  .manage {
    margin-left: auto;
    padding: 2px 6px;
    font-family: inherit;
    font-size: 11px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
    }
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .divider {
    flex-shrink: 0;
    width: 1px;
    height: 40px;
    margin: 0 4px;
    background: $color-border;
  }

  .thumb {
    position: relative;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 64px;
    height: 64px;
    padding: 0;
    overflow: hidden;
    background: $color-panel-bg;
    border: 1px solid transparent;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      border-color: $color-text-dim;
    }

    &.negative img {
      opacity: 0.55;
    }

    &.missing {
      opacity: 0.4;
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .ext {
    font-family: $font-mono;
    font-size: 10px;
    color: $color-text-dim;
    text-transform: uppercase;
  }

  .badge {
    position: absolute;
    top: 2px;
    right: 3px;
    font-size: 12px;
    line-height: 1;
    color: $color-error;
  }
</style>
