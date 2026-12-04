<script lang="ts">
  import { untrack } from 'svelte';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';
  import { DEFAULT_AUTO_TAG_PROMPT } from './prompt';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  type ValueKind = 'none' | 'text' | 'number';

  interface TagDraft {
    tag: SelectedTag | null;
    valueKind: ValueKind;
    hint: string;
  }

  const initialOptions = untrack(() => initial ?? {});

  function tagDrafts(value: unknown): TagDraft[] {
    if (!Array.isArray(value)) return [{ tag: null, valueKind: 'none', hint: '' }];
    const drafts = value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
      )
      .map((entry): TagDraft => {
        const kind = entry.valueKind;
        return {
          tag:
            typeof entry.tagId === 'number'
              ? {
                  tagId: entry.tagId,
                  name: typeof entry.tagName === 'string' ? entry.tagName : `#${entry.tagId}`,
                  color: null,
                }
              : null,
          valueKind: kind === 'text' || kind === 'number' ? kind : 'none',
          hint: typeof entry.hint === 'string' ? entry.hint : '',
        };
      });
    return drafts.length > 0 ? drafts : [{ tag: null, valueKind: 'none', hint: '' }];
  }

  let prompt = $state(
    typeof initialOptions.prompt === 'string' ? initialOptions.prompt : DEFAULT_AUTO_TAG_PROMPT,
  );
  let tags = $state<TagDraft[]>(tagDrafts(initialOptions.tags));
  let maxImageSize = $state(
    typeof initialOptions.maxImageSize === 'number' ? initialOptions.maxImageSize : 1024,
  );

  $effect(() => {
    const ids = tags.map((draft) => draft.tag?.tagId);
    const valid =
      prompt.trim() !== '' &&
      tags.length > 0 &&
      tags.every((draft) => draft.tag !== null) &&
      new Set(ids).size === ids.length &&
      Number.isInteger(maxImageSize) &&
      maxImageSize >= 256 &&
      maxImageSize <= 4096;
    if (!valid) {
      onChange(null);
      return;
    }
    onChange({
      prompt,
      tags: tags.map((draft) => ({
        tagId: draft.tag!.tagId,
        tagName: draft.tag!.name,
        valueKind: draft.valueKind,
        ...(draft.hint.trim() !== '' ? { hint: draft.hint.trim() } : {}),
      })),
      maxImageSize,
    });
  });

  function addTag() {
    tags.push({ tag: null, valueKind: 'none', hint: '' });
  }

  function removeTag(index: number) {
    tags.splice(index, 1);
  }
</script>

<div class="fields">
  <label>
    <span class="label">Prompt</span>
    <textarea rows="8" bind:value={prompt} aria-label="Prompt"></textarea>
  </label>
  <button type="button" class="text-button" onclick={() => (prompt = DEFAULT_AUTO_TAG_PROMPT)}>
    Reset to default
  </button>

  <table class="tag-table" aria-label="Tags to apply">
    <thead>
      <tr>
        <th class="tag-column" scope="col">Tag</th>
        <th class="kind-column" scope="col">Value</th>
        <th scope="col">Hint</th>
        <th class="actions-column" scope="col"><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each tags as draft, i (draft)}
        <tr>
          <td>
            <TagAutocompleteInput
              {libraryId}
              bind:selected={draft.tag}
              placeholder="Search tags"
              ariaLabel={`Tag ${i + 1}`}
            />
          </td>
          <td>
            <select bind:value={draft.valueKind} aria-label={`Value kind for tag ${i + 1}`}>
              <option value="none">No value</option>
              <option value="text">Text</option>
              <option value="number">Number</option>
            </select>
          </td>
          <td>
            <input
              type="text"
              bind:value={draft.hint}
              placeholder="Optional instruction"
              aria-label={`Hint for tag ${i + 1}`}
            />
          </td>
          <td class="actions-cell">
            <button
              type="button"
              class="text-button"
              aria-label={`Remove tag ${i + 1}`}
              onclick={() => removeTag(i)}
            >
              Remove
            </button>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <button type="button" class="text-button" onclick={addTag}>+ Add tag</button>

  <label>
    <span class="label">Max image size (pixels, 256 to 4096)</span>
    <input
      type="number"
      min="256"
      max="4096"
      bind:value={maxImageSize}
      aria-label="Max image size"
    />
  </label>
  <p class="hint">
    The job sends each image, resized to this size, with its metadata to the LLM endpoint in
    Settings. An admin sets the endpoint.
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

  .label {
    font-size: 11px;
    color: $color-text-dim;
  }

  textarea,
  input[type='text'],
  input[type='number'],
  select {
    width: 100%;
    padding: 8px 10px;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    font-family: inherit;
  }

  input[type='number'] {
    max-width: 160px;
  }

  textarea {
    resize: vertical;
  }

  .tag-table {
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
  }

  .tag-column {
    width: 32%;
  }

  .kind-column {
    width: 120px;
  }

  .actions-column {
    width: 72px;
  }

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
</style>
