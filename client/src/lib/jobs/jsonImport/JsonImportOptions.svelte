<script lang="ts">
  import { untrack } from 'svelte';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  interface PathDraft {
    path: string;
    direct: boolean;
    tag: SelectedTag | null;
  }

  const initialOptions = untrack(() => initial ?? {});

  function emptyPath(): PathDraft {
    return { path: '', direct: false, tag: null };
  }

  function tagFrom(entry: Record<string, unknown>): SelectedTag | null {
    if (typeof entry.tagId !== 'number') return null;
    return {
      tagId: entry.tagId,
      name: typeof entry.tagName === 'string' ? entry.tagName : `#${entry.tagId}`,
      color: null,
    };
  }

  function pathDrafts(value: unknown): PathDraft[] {
    if (!Array.isArray(value)) return [emptyPath()];
    const drafts = value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
      )
      .map((entry) => ({
        path: typeof entry.path === 'string' ? entry.path : '',
        direct: entry.direct === true,
        tag: tagFrom(entry),
      }));
    return drafts.length > 0 ? drafts : [emptyPath()];
  }

  function initialParent(): SelectedTag | null {
    const tagId = initialOptions.parentTagId;
    if (typeof tagId !== 'number') return null;
    return {
      tagId,
      name: typeof initialOptions.parentName === 'string' ? initialOptions.parentName : `#${tagId}`,
      color: null,
    };
  }

  let paths = $state<PathDraft[]>(pathDrafts(initialOptions.paths));
  let createIfMissing = $state(initialOptions.createIfMissing === true);
  let parent = $state<SelectedTag | null>(initialParent());
  let color = $state(typeof initialOptions.color === 'string' ? initialOptions.color : '#e74c3c');
  const hasDirect = $derived(paths.some((draft) => draft.direct));

  $effect(() => {
    const valid =
      paths.length > 0 &&
      paths.every((draft) => draft.path.trim() !== '' && (draft.direct || draft.tag !== null));
    if (!valid) {
      onChange(null);
      return;
    }
    onChange({
      paths: paths.map((draft) => ({
        path: draft.path.trim(),
        ...(draft.direct
          ? { direct: true }
          : { tagId: draft.tag!.tagId, tagName: draft.tag!.name }),
      })),
      ...(hasDirect && createIfMissing
        ? {
            createIfMissing: true,
            ...(parent !== null ? { parentTagId: parent.tagId, parentName: parent.name } : {}),
            color,
          }
        : {}),
    });
  });

  function addPath() {
    paths.push({ path: '', direct: false, tag: null });
  }

  function removePath(index: number) {
    paths.splice(index, 1);
  }
</script>

<div class="fields">
  <table class="path-table" aria-label="JSON paths">
    <thead>
      <tr>
        <th class="path-column" scope="col">JSON path</th>
        <th class="tag-column" scope="col">Tag to apply</th>
        <th class="direct-column" scope="col">Direct</th>
        {#if paths.length > 1}
          <th class="actions-column" scope="col"><span class="visually-hidden">Actions</span></th>
        {/if}
      </tr>
    </thead>
    <tbody>
      {#each paths as draft, i (draft)}
        <tr>
          <td>
            <input
              type="text"
              bind:value={draft.path}
              placeholder="Dot notation, e.g. author.name"
              aria-label={`JSON path ${i + 1}`}
            />
          </td>
          <td>
            <div class:greyed={draft.direct}>
              <TagAutocompleteInput
                {libraryId}
                bind:selected={draft.tag}
                disabled={draft.direct}
                placeholder="Search tags"
                ariaLabel={`Tag to apply for JSON path ${i + 1}`}
              />
            </div>
          </td>
          <td class="direct-cell">
            <input
              type="checkbox"
              bind:checked={draft.direct}
              aria-label={`Direct mode for JSON path ${i + 1}`}
            />
          </td>
          {#if paths.length > 1}
            <td class="actions-cell">
              <button
                type="button"
                class="text-button"
                aria-label={`Remove JSON path ${i + 1}`}
                onclick={() => removePath(i)}
              >
                Remove
              </button>
            </td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
  <p class="hint">Direct: extracted values are tag names, applied as tags.</p>
  <button type="button" class="text-button add-path" onclick={addPath}>+ Add JSON path</button>
  {#if hasDirect}
    <label class="checkbox-row">
      <input type="checkbox" bind:checked={createIfMissing} />
      <span>Create if missing</span>
    </label>
    {#if createIfMissing}
      <p class="hint">These settings apply to every direct JSON path.</p>
      <label>
        <span class="label">Parent for created tags</span>
        <TagAutocompleteInput
          {libraryId}
          bind:selected={parent}
          placeholder="No parent"
          ariaLabel="Parent for created tags"
        />
      </label>
      <label>
        <span class="label">Color for created tags</span>
        <input type="color" bind:value={color} aria-label="Color for created tags" />
      </label>
    {/if}
  {/if}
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

  .label {
    font-size: 11px;
    color: $color-text-dim;
  }

  input[type='text'] {
    width: 100%;
    padding: 10px 12px;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    font-family: inherit;
  }

  input::placeholder {
    color: $color-text-dim;
  }

  .checkbox-row {
    flex-direction: row;
    align-items: center;
    gap: $space-2;
    font-size: 13px;
    color: $color-text-strong;
  }

  .path-table {
    width: 100%;
    background: $color-panel-bg;
    border-collapse: collapse;
    border-radius: 2px;
    table-layout: fixed;
    text-align: left;

    th,
    td {
      padding: 10px;
      border-bottom: 1px solid $color-chip-bg;
      vertical-align: middle;
    }

    th {
      font-size: 11px;
      font-weight: 500;
      color: $color-text-dim;
    }

    tbody tr:last-child td {
      border-bottom: 0;
    }

    input[type='text'] {
      min-width: 0;
      padding: 8px 10px;
    }
  }

  .path-column {
    width: 34%;
  }

  .tag-column {
    width: 38%;
  }

  .direct-column {
    width: 64px;
    text-align: center;
  }

  .actions-column {
    width: 72px;
  }

  .direct-cell,
  .actions-cell {
    text-align: center;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .text-button {
    align-self: flex-start;
    padding: 0;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
    }
  }

  .hint {
    margin: 0;
    font-size: 11px;
    color: $color-text-dim;
  }

  .greyed {
    opacity: 0.45;
    pointer-events: none;
  }
</style>
