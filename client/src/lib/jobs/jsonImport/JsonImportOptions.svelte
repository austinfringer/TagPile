<script lang="ts">
  import { untrack } from 'svelte';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  interface PathDraft {
    path: string;
    direct: boolean;
    tag: SelectedTag | null;
    /** Direct mode: create the tags that do not exist. */
    createIfMissing: boolean;
    parent: SelectedTag | null;
    /** True: a created tag has no color of its own and inherits the color of its parent. */
    inheritColor: boolean;
    color: string;
  }

  const DEFAULT_COLOR = '#e74c3c';
  const CREATE_KEYS = ['createIfMissing', 'parentTagId', 'parentName', 'color'];
  const initialOptions = untrack(() => initial ?? {});

  function emptyPath(): PathDraft {
    return {
      path: '',
      direct: false,
      tag: null,
      createIfMissing: false,
      parent: null,
      inheritColor: true,
      color: DEFAULT_COLOR,
    };
  }

  function selectedTag(tagId: unknown, name: unknown): SelectedTag | null {
    if (typeof tagId !== 'number') return null;
    return { tagId, name: typeof name === 'string' ? name : `#${tagId}`, color: null };
  }

  /** Reads one path. A direct path with no create options of its own takes the legacy
   *  top-level ones, as the server does. */
  function pathDraft(entry: Record<string, unknown>): PathDraft {
    const direct = entry.direct === true;
    const hasOwn = CREATE_KEYS.some((key) => entry[key] !== undefined);
    const create = hasOwn ? entry : direct ? initialOptions : {};
    const color = typeof create.color === 'string' && create.color !== '' ? create.color : null;
    return {
      path: typeof entry.path === 'string' ? entry.path : '',
      direct,
      tag: selectedTag(entry.tagId, entry.tagName),
      createIfMissing: direct && create.createIfMissing === true,
      parent: selectedTag(create.parentTagId, create.parentName),
      inheritColor: color === null,
      color: color ?? DEFAULT_COLOR,
    };
  }

  function pathDrafts(value: unknown): PathDraft[] {
    if (!Array.isArray(value)) return [emptyPath()];
    const drafts = value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
      )
      .map(pathDraft);
    return drafts.length > 0 ? drafts : [emptyPath()];
  }

  function pathOptions(draft: PathDraft): Record<string, unknown> {
    const path = draft.path.trim();
    if (!draft.direct) return { path, tagId: draft.tag!.tagId, tagName: draft.tag!.name };
    if (!draft.createIfMissing) return { path, direct: true };
    return {
      path,
      direct: true,
      createIfMissing: true,
      ...(draft.parent !== null
        ? { parentTagId: draft.parent.tagId, parentName: draft.parent.name }
        : {}),
      color: draft.inheritColor ? null : draft.color,
    };
  }

  let paths = $state<PathDraft[]>(pathDrafts(initialOptions.paths));

  $effect(() => {
    const valid =
      paths.length > 0 &&
      paths.every((draft) => draft.path.trim() !== '' && (draft.direct || draft.tag !== null));
    if (!valid) {
      onChange(null);
      return;
    }
    onChange({ paths: paths.map(pathOptions) });
  });

  function addPath() {
    paths.push(emptyPath());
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
        <tr class:has-create={draft.direct}>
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
        {#if draft.direct}
          <tr class="create-row">
            <td colspan={paths.length > 1 ? 4 : 3}>
              <div class="create-options">
                <label class="checkbox-row">
                  <input
                    type="checkbox"
                    bind:checked={draft.createIfMissing}
                    aria-label={`Create if missing for JSON path ${i + 1}`}
                  />
                  <span>Create if missing</span>
                </label>
                {#if draft.createIfMissing}
                  <div class="parent-field">
                    <TagAutocompleteInput
                      {libraryId}
                      bind:selected={draft.parent}
                      placeholder="No parent"
                      ariaLabel={`Parent for created tags of JSON path ${i + 1}`}
                    />
                  </div>
                  <label class="checkbox-row">
                    <input
                      type="checkbox"
                      bind:checked={draft.inheritColor}
                      aria-label={`Inherit color for JSON path ${i + 1}`}
                    />
                    <span>Inherit color</span>
                  </label>
                  {#if !draft.inheritColor}
                    <input
                      type="color"
                      bind:value={draft.color}
                      aria-label={`Color for created tags of JSON path ${i + 1}`}
                    />
                  {/if}
                {/if}
              </div>
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
  <p class="hint">
    Direct: extracted values are tag names, applied as tags. Each direct path has its own options
    for created tags.
  </p>
  <button type="button" class="text-button add-path" onclick={addPath}>+ Add JSON path</button>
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

  .path-table tr.has-create td {
    border-bottom: 0;
    padding-bottom: 4px;
  }

  .path-table tr.create-row td {
    padding-top: 0;
  }

  .create-options {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: $space-3;
  }

  .parent-field {
    flex: 1 1 200px;
    min-width: 0;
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
