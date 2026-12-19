<script lang="ts">
  import {
    fetchExemplars,
    removeExemplar,
    reorderExemplars,
    resolveSelection,
    setExemplar,
    type ClientSelection,
    type Exemplar,
    type ExemplarPolarity,
  } from '../api';
  import BrowseFilesModal from '../browse/BrowseFilesModal.svelte';
  import { notifyRelationshipChanged, relationshipStamp } from '../contextmenu/contextmenu.svelte';
  import { navigate } from '../router.svelte';
  import { showToast } from '../toast.svelte';
  import FileTile from './FileTile.svelte';
  import WikiContent from './WikiContent.svelte';
  import type { WikiTagLookup } from './wiki';

  let {
    libraryId,
    tagId,
    lookup,
    debounceMs = 300,
  }: {
    libraryId: number;
    tagId: number;
    lookup: WikiTagLookup;
    /** Debounce of the search boxes in the file browser. */
    debounceMs?: number;
  } = $props();

  const MAX_ADD = 200;

  let exemplars = $state<Exemplar[]>([]);
  let loading = $state(true);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  /** File ids with a request in flight. */
  let busy = $state<number[]>([]);
  let editingId = $state<number | null>(null);
  let draft = $state('');
  /** The polarity that the open file browser adds, or null when it is closed. */
  let browsing = $state<ExemplarPolarity | null>(null);

  $effect(() => {
    const lib = libraryId;
    const tag = tagId;
    void relationshipStamp();
    let cancelled = false;
    fetchExemplars(lib, tag)
      .then((list) => {
        if (cancelled) return;
        exemplars = list;
        error = null;
      })
      .catch((e) => {
        if (!cancelled) error = e instanceof Error ? e.message : String(e);
      })
      .finally(() => {
        if (!cancelled) {
          loading = false;
          loaded = true;
        }
      });
    return () => {
      cancelled = true;
    };
  });

  const examples = $derived(exemplars.filter((e) => e.polarity === 'positive'));
  const nonExamples = $derived(exemplars.filter((e) => e.polarity === 'negative'));

  async function run(fileId: number, action: () => Promise<void>): Promise<boolean> {
    busy = [...busy, fileId];
    try {
      await action();
      notifyRelationshipChanged();
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
      return false;
    } finally {
      busy = busy.filter((id) => id !== fileId);
    }
  }

  function startEdit(exemplar: Exemplar) {
    editingId = exemplar.fileId;
    draft = exemplar.description;
  }

  async function saveEdit(exemplar: Exemplar) {
    const ok = await run(exemplar.fileId, async () => {
      await setExemplar(libraryId, tagId, exemplar.fileId, {
        polarity: exemplar.polarity,
        description: draft,
      });
    });
    if (ok) editingId = null;
  }

  function move(exemplar: Exemplar) {
    const polarity: ExemplarPolarity = exemplar.polarity === 'positive' ? 'negative' : 'positive';
    return run(exemplar.fileId, async () => {
      await setExemplar(libraryId, tagId, exemplar.fileId, { polarity });
    });
  }

  /** Swap a tile with its neighbor, show the new order, and send the full order. */
  async function shift(exemplar: Exemplar, step: -1 | 1) {
    const gallery = exemplars.filter((e) => e.polarity === exemplar.polarity);
    const from = gallery.findIndex((e) => e.fileId === exemplar.fileId);
    const to = from + step;
    if (from < 0 || to < 0 || to >= gallery.length) return;
    const next = [...gallery];
    [next[from], next[to]] = [next[to]!, next[from]!];
    const others = exemplars.filter((e) => e.polarity !== exemplar.polarity);
    exemplars = exemplar.polarity === 'positive' ? [...next, ...others] : [...others, ...next];
    try {
      await reorderExemplars(
        libraryId,
        tagId,
        exemplar.polarity,
        next.map((e) => e.fileId),
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
    notifyRelationshipChanged();
  }

  /** Adds the files of a browser selection (files and folders) as exemplars. */
  async function addSelection(polarity: ExemplarPolarity, selection: ClientSelection) {
    const resolved = await resolveSelection(libraryId, selection, MAX_ADD);
    const ids = resolved.files.map((file) => file.fileId);
    let added = 0;
    let failed = 0;
    for (const fileId of ids) {
      try {
        await setExemplar(libraryId, tagId, fileId, { polarity });
        added++;
      } catch {
        failed++;
      }
    }
    notifyRelationshipChanged();
    const noun = polarity === 'positive' ? 'example' : 'non-example';
    let message = `Added ${added} ${noun}${added === 1 ? '' : 's'}`;
    if (failed > 0) message += `; ${failed} file${failed === 1 ? '' : 's'} failed`;
    if (resolved.total > MAX_ADD) message += `. Only the first ${MAX_ADD} files were added.`;
    showToast(message, failed > 0 ? 'error' : 'success');
  }

  function remove(exemplar: Exemplar) {
    return run(exemplar.fileId, async () => {
      await removeExemplar(libraryId, tagId, exemplar.fileId);
    });
  }
</script>

{#snippet gallery(
  title: string,
  label: string,
  items: Exemplar[],
  empty: string,
  otherLabel: string,
)}
  <section class="gallery" aria-label={label}>
    <h3>{title} ({items.length})</h3>
    {#if items.length === 0}
      <p class="placeholder">{empty}</p>
    {:else}
      <div class="tiles">
        {#each items as exemplar, index (exemplar.fileId)}
          {@const name = exemplar.file.name}
          {@const disabled = busy.includes(exemplar.fileId)}
          <article class="exemplar" aria-label={name}>
            <FileTile
              file={exemplar.file}
              size="small"
              missing={exemplar.file.missing}
              onclick={() => navigate(`/files/${exemplar.fileId}`)}
            />
            {#if editingId === exemplar.fileId}
              <textarea aria-label="Description of {name}" rows="4" bind:value={draft} {disabled}
              ></textarea>
              <div class="actions">
                <button
                  type="button"
                  aria-label="Save description of {name}"
                  {disabled}
                  onclick={() => void saveEdit(exemplar)}
                >
                  Save
                </button>
                <button
                  type="button"
                  aria-label="Cancel editing {name}"
                  {disabled}
                  onclick={() => (editingId = null)}
                >
                  Cancel
                </button>
              </div>
            {:else}
              {#if exemplar.description}
                <WikiContent text={exemplar.description} {lookup} class="description" />
              {:else}
                <p class="placeholder">No description.</p>
              {/if}
              <div class="actions">
                <button
                  type="button"
                  aria-label="Move {name} earlier"
                  disabled={disabled || index === 0}
                  onclick={() => void shift(exemplar, -1)}
                >
                  Move earlier
                </button>
                <button
                  type="button"
                  aria-label="Move {name} later"
                  disabled={disabled || index === items.length - 1}
                  onclick={() => void shift(exemplar, 1)}
                >
                  Move later
                </button>
                <button
                  type="button"
                  aria-label="Edit description of {name}"
                  {disabled}
                  onclick={() => startEdit(exemplar)}
                >
                  Edit description
                </button>
                <button
                  type="button"
                  aria-label="Move {name} to {otherLabel}"
                  {disabled}
                  onclick={() => void move(exemplar)}
                >
                  Move to {otherLabel}
                </button>
                <button
                  type="button"
                  aria-label="Remove {name}"
                  {disabled}
                  onclick={() => void remove(exemplar)}
                >
                  Remove
                </button>
              </div>
            {/if}
          </article>
        {/each}
      </div>
    {/if}
  </section>
{/snippet}

<section class="panel" aria-label="Exemplars">
  <h2 class="section-title">Exemplars</h2>
  <div class="add-row">
    <button type="button" onclick={() => (browsing = 'positive')}>Add examples…</button>
    <button type="button" onclick={() => (browsing = 'negative')}>Add non-examples…</button>
  </div>
  {#if browsing}
    {@const polarity = browsing}
    <BrowseFilesModal
      {libraryId}
      title={polarity === 'positive' ? 'Add examples' : 'Add non-examples'}
      addLabel={polarity === 'positive' ? 'Add as examples' : 'Add as non-examples'}
      {debounceMs}
      onAdd={(selection) => addSelection(polarity, selection)}
      onClose={() => (browsing = null)}
    />
  {/if}
  {#if loading && !loaded}
    <p class="placeholder">Loading exemplars…</p>
  {:else if error}
    <p class="error">{error}</p>
  {:else}
    {@render gallery(
      'Examples',
      'Examples',
      examples,
      'No examples yet. Right-click a tag on a file to add one.',
      'Not examples',
    )}
    {@render gallery(
      'Not examples',
      'Not examples',
      nonExamples,
      'No non-examples yet.',
      'Examples',
    )}
  {/if}
</section>

<style lang="scss">
  @use '../../styles/variables' as *;

  .panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    background: $color-sidebar-bg;
    border-radius: 2px;
  }

  .section-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: $color-text-strong;
  }

  .gallery {
    display: flex;
    flex-direction: column;
    gap: 8px;

    h3 {
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      color: $color-text-dim;
    }
  }

  .tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .exemplar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 180px;
    font-size: 12px;
  }

  .exemplar :global(.description) {
    font-size: 12px;
  }

  textarea {
    width: 100%;
    padding: 6px 8px;
    box-sizing: border-box;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    resize: vertical;
    background: $color-chip-bg;
    border: 1px solid transparent;
    border-radius: 2px;
  }

  .add-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .add-row button,
  .actions button {
    padding: 3px 6px;
    font-family: inherit;
    font-size: 11px;
    color: $color-text-inactive;
    cursor: pointer;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;

    &:hover:not(:disabled) {
      color: $color-text-strong;
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.5;
    }
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .placeholder {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }
</style>
