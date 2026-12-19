<script lang="ts">
  import { untrack } from 'svelte';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';
  import { DEFAULT_SINGLE_TURN_PROMPT, TOOLS } from './prompt';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  interface TagDraft {
    tag: SelectedTag | null;
    hint: string;
  }

  const initialOptions = untrack(() => initial ?? {});

  function tagDrafts(value: unknown): TagDraft[] {
    if (!Array.isArray(value)) return [{ tag: null, hint: '' }];
    const drafts = value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
      )
      .map((entry): TagDraft => {
        return {
          tag:
            typeof entry.tagId === 'number'
              ? {
                  tagId: entry.tagId,
                  name: typeof entry.tagName === 'string' ? entry.tagName : `#${entry.tagId}`,
                  color: null,
                }
              : null,
          hint: typeof entry.hint === 'string' ? entry.hint : '',
        };
      });
    return drafts;
  }

  //A saved auto-tag job has no tool list; it used add_tag.
  function initialTools(value: unknown): string[] {
    if (!Array.isArray(value)) return ['add_tag'];
    return value.filter((name): name is string => TOOLS.some((tool) => tool.name === name));
  }

  let prompt = $state(
    typeof initialOptions.prompt === 'string' ? initialOptions.prompt : DEFAULT_SINGLE_TURN_PROMPT,
  );
  let tools = $state<string[]>(initialTools(initialOptions.tools));
  let tags = $state<TagDraft[]>(tagDrafts(initialOptions.tags));
  let maxImageSize = $state(
    typeof initialOptions.maxImageSize === 'number' ? initialOptions.maxImageSize : 1024,
  );

  $effect(() => {
    const ids = tags.map((draft) => draft.tag?.tagId);
    const valid =
      prompt.trim() !== '' &&
      (!tools.includes('add_tag') || tags.length > 0) &&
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
      tools: TOOLS.map((tool) => tool.name).filter((name) => tools.includes(name)),
      tags: tags.map((draft) => ({
        tagId: draft.tag!.tagId,
        tagName: draft.tag!.name,
        ...(draft.hint.trim() !== '' ? { hint: draft.hint.trim() } : {}),
      })),
      maxImageSize,
    });
  });

  function addTag() {
    tags.push({ tag: null, hint: '' });
  }

  function toggleTool(name: string, on: boolean) {
    tools = on ? [...tools, name] : tools.filter((tool) => tool !== name);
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
  <button type="button" class="text-button" onclick={() => (prompt = DEFAULT_SINGLE_TURN_PROMPT)}>
    Reset to default
  </button>

  <fieldset class="tools">
    <legend class="label">Tools the model can call</legend>
    {#each TOOLS as tool (tool.name)}
      <label class="tool">
        <input
          type="checkbox"
          checked={tools.includes(tool.name)}
          onchange={(event) => toggleTool(tool.name, event.currentTarget.checked)}
          aria-label={`Tool ${tool.name}`}
        />
        <span>
          <code>{tool.label}</code>
          <span class="hint">{tool.description}</span>
        </span>
      </label>
    {/each}
  </fieldset>

  <table class="tag-table" aria-label="Tags to apply">
    <thead>
      <tr>
        <th class="tag-column" scope="col">Tag</th>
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
    The job sends each image, resized to this size, with its metadata, the tags above with their
    aliases and hints, and the tools to the LLM endpoint in Settings. The model gets one turn for
    each file. An admin sets the endpoint.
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
  input[type='number'] {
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

  .tools {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    margin: 0;
    padding: 0;
    border: 0;

    legend {
      margin-bottom: $space-1;
      padding: 0;
    }
  }

  .tool {
    flex-direction: row;
    align-items: flex-start;
    gap: $space-2;
    font-size: 13px;
    color: $color-text-strong;

    > span {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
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
