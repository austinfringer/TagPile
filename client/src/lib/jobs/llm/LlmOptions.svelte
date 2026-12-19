<script lang="ts">
  import { untrack } from 'svelte';
  import { fetchLlmTools, fetchTagGraph, type LlmToolDefinition, type TagGraph } from '../../api';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';
  import { DEFAULT_LLM_PROMPT, MAX_TURNS, TOOLS } from './prompt';
  import { MAX_RESOLVED_TAGS, expandLlmTags } from './tags';
  import { customDescriptions, previewTools } from './toolDefinitions';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  interface TagDraft {
    tag: SelectedTag | null;
    recursive: boolean;
    hint: string;
  }

  const initialOptions = untrack(() => initial ?? {});

  function tagDrafts(value: unknown): TagDraft[] {
    if (!Array.isArray(value)) return [{ tag: null, recursive: false, hint: '' }];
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
          recursive: entry.recursive === true,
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

  function initialDescriptions(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  }

  let prompt = $state(
    typeof initialOptions.prompt === 'string' ? initialOptions.prompt : DEFAULT_LLM_PROMPT,
  );
  let tools = $state<string[]>(initialTools(initialOptions.tools));
  let tags = $state<TagDraft[]>(tagDrafts(initialOptions.tags));
  let maxImageSize = $state(
    typeof initialOptions.maxImageSize === 'number' ? initialOptions.maxImageSize : 1024,
  );
  /** The description text of each tool. A tool with no saved description gets its default. */
  let descriptions = $state<Record<string, string>>(
    initialDescriptions(initialOptions.toolDescriptions),
  );
  let toolDefaults = $state<LlmToolDefinition[]>([]);
  let toolsError = $state<string | null>(null);
  const checkedTools = $derived(TOOLS.map((tool) => tool.name).filter((n) => tools.includes(n)));
  const toolJson = $derived(
    JSON.stringify(previewTools(toolDefaults, checkedTools, descriptions), null, 2),
  );

  $effect(() => {
    fetchLlmTools()
      .then((list) => {
        toolDefaults = list;
        for (const tool of list) {
          const name = tool.function.name;
          if (untrack(() => descriptions[name]) === undefined) {
            descriptions[name] = tool.function.description;
          }
        }
      })
      .catch((error: unknown) => {
        toolsError = error instanceof Error ? error.message : 'Could not load the tools';
      });
  });

  function resetDescription(name: string) {
    const fallback = toolDefaults.find((tool) => tool.function.name === name);
    descriptions[name] = fallback?.function.description ?? '';
  }

  //A saved job from before turns has no maxTurns: it had one turn.
  let maxTurns = $state(typeof initialOptions.maxTurns === 'number' ? initialOptions.maxTurns : 1);
  const turnsValid = $derived(Number.isInteger(maxTurns) && maxTurns >= 1 && maxTurns <= MAX_TURNS);
  /** The checked tools that need 2 or more turns, when the form has fewer. */
  const toolsThatNeedTurns = $derived(
    turnsValid && maxTurns < 2
      ? TOOLS.filter((tool) => tool.needsTurns && tools.includes(tool.name)).map((t) => t.name)
      : [],
  );

  //The tag graph shows which tags a recursive entry adds. Without it the form still works.
  let graph = $state<TagGraph | null>(null);
  $effect(() => {
    const id = libraryId;
    graph = null;
    fetchTagGraph(id)
      .then((loaded) => {
        if (id === libraryId) graph = loaded;
      })
      .catch(() => {});
  });

  const hasRecursive = $derived(tags.some((draft) => draft.tag !== null && draft.recursive));
  const expanded = $derived(
    graph && hasRecursive
      ? expandLlmTags(
          graph,
          tags
            .filter((draft) => draft.tag !== null)
            .map((draft) => ({ tagId: draft.tag!.tagId, recursive: draft.recursive })),
        )
      : null,
  );
  const tooMany = $derived((expanded?.length ?? 0) > MAX_RESOLVED_TAGS);

  $effect(() => {
    const ids = tags.map((draft) => draft.tag?.tagId);
    const valid =
      prompt.trim() !== '' &&
      tags.every((draft) => draft.tag !== null) &&
      new Set(ids).size === ids.length &&
      Number.isInteger(maxImageSize) &&
      maxImageSize >= 256 &&
      maxImageSize <= 4096 &&
      turnsValid &&
      toolsThatNeedTurns.length === 0 &&
      !tooMany;
    if (!valid) {
      onChange(null);
      return;
    }
    const edited = customDescriptions(descriptions, toolDefaults);
    onChange({
      prompt,
      tools: checkedTools,
      tags: tags.map((draft) => ({
        tagId: draft.tag!.tagId,
        tagName: draft.tag!.name,
        ...(draft.recursive ? { recursive: true } : {}),
        ...(draft.hint.trim() !== '' ? { hint: draft.hint.trim() } : {}),
      })),
      maxImageSize,
      maxTurns,
      ...(Object.keys(edited).length > 0 ? { toolDescriptions: edited } : {}),
    });
  });

  function addTag() {
    tags.push({ tag: null, recursive: false, hint: '' });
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
  <button type="button" class="text-button" onclick={() => (prompt = DEFAULT_LLM_PROMPT)}>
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
      {#if tools.includes(tool.name)}
        <div class="tool-description">
          <label>
            <span class="label">Description of {tool.name} for the model</span>
            <textarea
              rows="4"
              bind:value={descriptions[tool.name]}
              aria-label={`Description of ${tool.name}`}></textarea>
          </label>
          <button type="button" class="text-button" onclick={() => resetDescription(tool.name)}>
            Reset {tool.name} to default
          </button>
        </div>
      {/if}
    {/each}
    {#if toolsError}
      <p class="error" role="alert">{toolsError}</p>
    {/if}
    {#if checkedTools.length > 0}
      <details class="tool-json">
        <summary>Tool JSON sent to the model</summary>
        <pre aria-label="Tool JSON">{toolJson}</pre>
      </details>
    {/if}
  </fieldset>

  <table class="tag-table" aria-label="Tags to apply">
    <thead>
      <tr>
        <th class="tag-column" scope="col">Tag</th>
        <th class="recursive-column" scope="col">Recursive</th>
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
          <td class="recursive-cell">
            <input
              type="checkbox"
              bind:checked={draft.recursive}
              aria-label={`Recursive tag ${i + 1}`}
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
  {#if expanded}
    {#if tooMany}
      <p class="error" role="alert">
        The tags expand to {expanded.length} tags. A run may have at most {MAX_RESOLVED_TAGS}.
      </p>
    {/if}
    <details class="expanded">
      <summary>
        The job gives the model {expanded.length}
        {expanded.length === 1 ? 'tag' : 'tags'}
      </summary>
      <p aria-label="Expanded tags">{expanded.map((tag) => tag.name).join(', ') || 'None'}</p>
    </details>
  {/if}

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
  <label>
    <span class="label">Max turns (1 to {MAX_TURNS})</span>
    <input type="number" min="1" max={MAX_TURNS} bind:value={maxTurns} aria-label="Max turns" />
  </label>
  {#if toolsThatNeedTurns.length > 0}
    <p class="error" role="alert">
      {toolsThatNeedTurns.join(', ')} needs 2 or more turns: its result comes back in the next turn.
    </p>
  {/if}
  <p class="hint">
    The job sends each image, resized to this size, with its metadata, the tags above with their
    hints and details (aliases, parents, children, relationships, and wiki), and the tools to the
    LLM endpoint in Settings. An admin sets the endpoint. With 1 turn, the model replies one time
    for each file. With more turns, the job sends the tool results back, and the model can call
    tools again. A file stops when the model calls no tool or when it gets to the turn limit.
    Recursive also gives the model each tag under the tag, with the same hint; a category tag under
    it is not given.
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

  .tool-description {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: $space-1;
    margin-left: 24px;

    label {
      width: 100%;
    }
  }

  .tool-json {
    font-size: 12px;
    color: $color-text-dim;

    pre {
      max-height: 400px;
      overflow: auto;
      padding: $space-2;
      font-size: 12px;
      color: $color-text-strong;
      background: $color-panel-bg;
      white-space: pre-wrap;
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

  .recursive-column {
    width: 80px;
  }

  .actions-column {
    width: 72px;
  }

  .recursive-cell,
  .actions-cell {
    text-align: center;
  }

  .expanded {
    font-size: 12px;
    color: $color-text-dim;

    summary {
      cursor: pointer;
    }

    p {
      margin: 4px 0 0;
      color: $color-text-strong;
    }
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
