<script module lang="ts">
  export type { JobDraft } from './JobDraft';
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { fetchLibraries, type LibrarySummary, type SavedSelection } from '../api';
  import type { JobDraft } from './JobDraft';
  import { jobTypeDefinition, jobTypes } from './registry';
  import SelectionEditor from './SelectionEditor.svelte';

  let {
    initial,
    libraryLocked = false,
    onChange,
  }: {
    initial?: JobDraft;
    libraryLocked?: boolean;
    onChange: (draft: JobDraft | null) => void;
  } = $props();

  const initialDraft = untrack(() => initial);

  let libraries = $state<LibrarySummary[] | null>(null);
  let loadError = $state<string | null>(null);
  let jobType = $state(initialDraft?.jobType ?? jobTypes()[0]?.type ?? '');
  let libraryIdText = $state(initialDraft ? String(initialDraft.libraryId) : '');
  let selectionState = $state<{
    key: string;
    selection: SavedSelection | null;
    valid: boolean;
  } | null>(null);
  let optionsState = $state<{
    key: string;
    options: Record<string, unknown> | null;
  } | null>(null);

  const activeDefinition = $derived(jobTypeDefinition(jobType));
  const activeKey = $derived(`${jobType}:${libraryIdText}`);
  const useInitial = $derived(
    initialDraft !== undefined &&
      initialDraft.jobType === jobType &&
      String(initialDraft.libraryId) === libraryIdText,
  );
  const initialOptions = $derived(useInitial ? initialDraft?.options : undefined);
  const initialSelection = $derived(useInitial ? (initialDraft?.selection ?? null) : null);

  $effect(() => {
    fetchLibraries()
      .then((libs) => (libraries = libs))
      .catch((e: unknown) => (loadError = e instanceof Error ? e.message : String(e)));
  });

  $effect(() => {
    const libraryId = Number(libraryIdText);
    const selection = selectionState;
    const options = optionsState;
    if (
      libraryIdText === '' ||
      !Number.isInteger(libraryId) ||
      libraryId <= 0 ||
      !activeDefinition ||
      selection?.key !== activeKey ||
      options?.key !== activeKey ||
      !selection.valid ||
      options.options === null
    ) {
      onChange(null);
      return;
    }
    onChange({
      jobType,
      libraryId,
      options: options.options,
      selection: selection.selection,
    });
  });
</script>

<div class="job-draft-form">
  <label class="field">
    <span class="label">Job type</span>
    <select bind:value={jobType}>
      {#each jobTypes() as type (type.type)}
        <option value={type.type}>{type.label}</option>
      {/each}
    </select>
  </label>

  <label class="field">
    <span class="label">Library</span>
    {#if loadError}
      <p class="error">Libraries unavailable: {loadError}</p>
    {:else if libraries === null}
      <p class="loading">Loading libraries…</p>
    {:else if libraries.length === 0}
      <p class="error">No libraries yet — create one under Settings.</p>
    {:else}
      <select bind:value={libraryIdText} disabled={libraryLocked || libraries.length === 0}>
        <option value="" disabled>Select a library</option>
        {#each libraries as lib (lib.library_id)}
          <option value={String(lib.library_id)}>{lib.name}</option>
        {/each}
      </select>
    {/if}
  </label>

  {#if activeDefinition}
    {#key activeKey}
      {@const key = activeKey}
      <SelectionEditor
        support={activeDefinition.selection}
        value={initialSelection}
        onChange={(selection, valid) => (selectionState = { key, selection, valid })}
      />
      {#if libraryIdText !== ''}
        {@const Options = activeDefinition.Options}
        <Options
          libraryId={Number(libraryIdText)}
          initial={initialOptions}
          onChange={(options) => (optionsState = { key, options })}
        />
      {/if}
    {/key}
  {/if}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .job-draft-form {
    display: flex;
    flex-direction: column;
    gap: $space-3;
    width: 100%;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: $space-1;
  }

  .label {
    font-size: 11px;
    color: $color-text-dim;
  }

  select {
    width: 100%;
    padding: 10px 12px;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    font-family: inherit;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .loading {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }
</style>
