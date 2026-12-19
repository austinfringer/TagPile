<script lang="ts">
  import Button from '../Button.svelte';
  import { fetchLibraries, type ClientSelection, type LibrarySummary } from '../api';
  import FileBrowser from './FileBrowser.svelte';
  import { clearSelection, clientSelection, selectionCount } from '../selection.svelte';
  import { showToast } from '../toast.svelte';

  /** A full Browse view in a modal. The user selects files or folders and adds them with
   *  one button. The modal uses the shared selection: it clears it when it opens and when
   *  it closes. */
  let {
    libraryId,
    title = 'Browse files',
    addLabel = 'Add selected',
    debounceMs = 300,
    onAdd,
    onClose,
  }: {
    libraryId: number;
    title?: string;
    addLabel?: string;
    debounceMs?: number;
    /** Adds the selection. Throwing keeps the modal open and shows the error. */
    onAdd: (selection: ClientSelection) => Promise<void>;
    onClose: () => void;
  } = $props();

  let library = $state<LibrarySummary | null>(null);
  let loadError = $state<string | null>(null);
  let query = $state('');
  let adding = $state(false);

  const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

  $effect(() => {
    clearSelection();
    return clearSelection;
  });

  $effect(() => {
    const id = libraryId;
    void (async () => {
      try {
        const libs = await fetchLibraries();
        library = libs.find((lib) => lib.library_id === id) ?? null;
        if (library === null) loadError = 'Library not found.';
      } catch (e) {
        loadError = errorMessage(e);
      }
    })();
  });

  async function add() {
    if (selectionCount() === 0 || adding) return;
    adding = true;
    try {
      await onAdd(clientSelection(query));
      onClose();
    } catch (e) {
      showToast(errorMessage(e), 'error');
    } finally {
      adding = false;
    }
  }
</script>

<div class="overlay" role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label={title}>
    <header>
      <p class="modal-title">{title}</p>
      <span class="readout">
        {selectionCount() === 0
          ? 'Select files or folders. Ctrl-click and Shift-click select more than one.'
          : `${selectionCount()} selected`}
      </span>
      <div class="actions">
        <Button label="Cancel" onclick={onClose} />
        <Button
          label={addLabel}
          accent
          disabled={selectionCount() === 0 || adding}
          onclick={() => void add()}
        />
      </div>
    </header>
    <div class="body">
      {#if loadError}
        <p class="error">{loadError}</p>
      {:else if library === null}
        <p class="placeholder">Loading library…</p>
      {:else}
        <FileBrowser {library} {debounceMs} bind:query onEscape={onClose} />
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgb(0 0 0 / 60%);
  }

  .modal {
    display: flex;
    flex-direction: column;
    width: min(1400px, 94vw);
    height: 90vh;
    background: $color-shell-bg;
    border-radius: 2px;
    overflow: hidden;
  }

  header {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 10px 16px;
    background: $color-panel-bg;
  }

  .modal-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: $color-jobs-accent;
  }

  .readout {
    flex: 1;
    font-size: 12px;
    color: $color-text-dim;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .placeholder,
  .error {
    margin: 0;
    padding: 16px;
    font-size: 13px;
  }

  .placeholder {
    color: $color-text-dim;
  }

  .error {
    color: $color-error;
  }
</style>
