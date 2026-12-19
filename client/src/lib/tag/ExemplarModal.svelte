<script lang="ts">
  import { untrack } from 'svelte';
  import Button from '../Button.svelte';
  import { fetchExemplars, setExemplar, type Exemplar, type ExemplarPolarity } from '../api';
  import { notifyRelationshipChanged, resolveLibraryId } from '../contextmenu/contextmenu.svelte';
  import { showToast } from '../toast.svelte';
  import TagAutocompleteInput, { type SelectedTag } from './TagAutocompleteInput.svelte';

  let {
    fileId,
    fileName = null,
    tagId = null,
    tagName = null,
    polarity,
    libraryId = null,
    debounceMs = 150,
    onSaved,
    onClose,
  }: {
    fileId: number;
    /** Shown in the text. Optional. */
    fileName?: string | null;
    /** Null: the modal shows a tag picker. */
    tagId?: number | null;
    tagName?: string | null;
    /** The polarity that is selected when the modal opens. */
    polarity: ExemplarPolarity;
    libraryId?: number | null;
    debounceMs?: number;
    onSaved?: (exemplar: Exemplar) => void;
    onClose: () => void;
  } = $props();

  const pickTag = $derived(tagId === null);

  let resolvedLibraryId = $state<number | null>(null);
  // The props give only the initial values; the user changes them in the modal.
  let selectedTag = $state<SelectedTag | null>(
    untrack(() => (tagId === null ? null : { tagId, name: tagName ?? `#${tagId}`, color: null })),
  );
  let choice = $state<ExemplarPolarity>(untrack(() => polarity));
  let description = $state('');
  let existing = $state<Exemplar | null>(null);
  let saving = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    const explicit = libraryId;
    let cancelled = false;
    resolveLibraryId(explicit)
      .then((id) => {
        if (!cancelled) resolvedLibraryId = id;
      })
      .catch(() => {
        if (!cancelled) resolvedLibraryId = null;
      });
    return () => {
      cancelled = true;
    };
  });

  // Load the stored exemplar of the chosen tag, if the file has one.
  $effect(() => {
    const lib = resolvedLibraryId;
    const tag = selectedTag?.tagId ?? null;
    if (lib === null || tag === null) return;
    let cancelled = false;
    fetchExemplars(lib, tag)
      .then((list) => {
        if (cancelled) return;
        const found = list.find((item) => item.fileId === fileId) ?? null;
        existing = found;
        if (found) description = found.description;
      })
      .catch(() => {
        // The field stays empty.
      });
    return () => {
      cancelled = true;
    };
  });

  const title = $derived(existing ? 'Edit exemplar' : 'Make exemplar');
  const canSave = $derived(!saving && selectedTag !== null);

  async function save() {
    if (!canSave || saving || selectedTag === null) return;
    const tag = selectedTag;
    saving = true;
    error = null;
    try {
      const libId = resolvedLibraryId ?? (await resolveLibraryId(libraryId));
      const exemplar = await setExemplar(libId, tag.tagId, fileId, {
        polarity: choice,
        description,
      });
      notifyRelationshipChanged();
      showToast(
        choice === 'positive'
          ? `Saved as an example of ${tag.name}`
          : `Saved as a non-example of ${tag.name}`,
        'success',
      );
      onSaved?.(exemplar);
      onClose();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  }

  function onTextareaKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="overlay" role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label={title}>
    <p class="modal-title">{title}</p>
    <p class="modal-body">
      File <span class="name">{fileName ?? `#${fileId}`}</span>{#if !pickTag}
        and tag <span class="name">{tagName ?? `#${tagId}`}</span>{/if}.
    </p>

    {#if pickTag}
      <div class="field">
        <span class="label">Tag</span>
        <TagAutocompleteInput
          libraryId={resolvedLibraryId}
          bind:selected={selectedTag}
          disabled={saving}
          {debounceMs}
          ariaLabel="Tag"
        />
      </div>
    {/if}

    <fieldset class="field kind">
      <legend class="label">Kind</legend>
      <label>
        <input type="radio" name="exemplar-kind" value="positive" bind:group={choice} />
        Example
      </label>
      <label>
        <input type="radio" name="exemplar-kind" value="negative" bind:group={choice} />
        Not an example
      </label>
    </fieldset>

    <label class="field">
      <span class="label">Description</span>
      <textarea
        aria-label="Description"
        rows="4"
        placeholder="Why is this file a good or a bad example? Markdown and [[tag]] links work."
        bind:value={description}
        disabled={saving}
        onkeydown={onTextareaKeydown}></textarea>
    </label>

    {#if error}
      <p class="error">{error}</p>
    {/if}

    <div class="modal-actions">
      <Button label="Save" accent disabled={!canSave} onclick={() => void save()} />
      <Button label="Cancel" onclick={onClose} />
    </div>
  </div>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 150;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgb(0 0 0 / 60%);
  }

  .modal {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 420px;
    padding: 16px;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
  }

  .modal-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: $color-text-strong;
  }

  .modal-body {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .name {
    font-weight: 600;
    color: $color-text-strong;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  fieldset.kind {
    padding: 0;
    margin: 0;
    border: 0;

    label {
      display: flex;
      gap: 6px;
      align-items: center;
      font-size: 13px;
      color: $color-text-strong;
    }
  }

  .label {
    padding: 0;
    font-size: 11px;
    color: $color-text-dim;
  }

  textarea {
    width: 100%;
    padding: 8px 10px;
    font-family: inherit;
    font-size: 13px;
    color: $color-text-strong;
    resize: vertical;
    background: $color-chip-bg;
    border: 1px solid transparent;
    border-radius: 2px;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .modal-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
