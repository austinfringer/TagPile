<script lang="ts">
  import { untrack } from 'svelte';
  import { fetchTagGraph, type TagGraph } from '../../api';
  import TagAutocompleteInput, { type SelectedTag } from '../../tag/TagAutocompleteInput.svelte';
  import type { JobOptionProps } from '../registry';
  import {
    DEFAULT_DECISION_INSTRUCTIONS,
    DEFAULT_QUESTION_TEXT,
    MAX_IMAGE_SIDE,
    MAX_QUESTIONS,
    MIN_IMAGE_SIDE,
    expandQuestions,
  } from './questions';

  let { libraryId, initial, onChange }: JobOptionProps = $props();

  interface QuestionDraft {
    tag: SelectedTag | null;
    recursive: boolean;
    text: string;
  }

  const initialOptions = untrack(() => initial ?? {});

  function questionDrafts(value: unknown): QuestionDraft[] {
    if (!Array.isArray(value)) return [{ tag: null, recursive: false, text: '' }];
    return value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
      )
      .map((entry) => ({
        tag:
          typeof entry.tagId === 'number'
            ? {
                tagId: entry.tagId,
                name: typeof entry.tagName === 'string' ? entry.tagName : `#${entry.tagId}`,
                color: null,
              }
            : null,
        recursive: entry.recursive === true,
        text: typeof entry.text === 'string' ? entry.text : '',
      }));
  }

  let instructions = $state(
    typeof initialOptions.instructions === 'string'
      ? initialOptions.instructions
      : DEFAULT_DECISION_INSTRUCTIONS,
  );
  let questions = $state<QuestionDraft[]>(questionDrafts(initialOptions.questions));
  let maxImageSize = $state(
    typeof initialOptions.maxImageSize === 'number' ? initialOptions.maxImageSize : 1024,
  );

  //The tag graph shows which tags a recursive question adds. Without it the form still works.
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

  const expanded = $derived(
    graph
      ? expandQuestions(
          graph,
          questions
            .filter((draft) => draft.tag !== null)
            .map((draft) => ({ tagId: draft.tag!.tagId, recursive: draft.recursive })),
        )
      : null,
  );
  const tooMany = $derived((expanded?.tags.length ?? 0) > MAX_QUESTIONS);
  const noTags = $derived(
    expanded !== null &&
      expanded.tags.length === 0 &&
      expanded.categoryErrors.length === 0 &&
      questions.some((draft) => draft.tag !== null),
  );

  $effect(() => {
    const ids = questions.map((draft) => draft.tag?.tagId);
    const valid =
      questions.length > 0 &&
      questions.every((draft) => draft.tag !== null) &&
      new Set(ids).size === ids.length &&
      Number.isInteger(maxImageSize) &&
      maxImageSize >= MIN_IMAGE_SIDE &&
      maxImageSize <= MAX_IMAGE_SIDE &&
      (expanded === null || expanded.categoryErrors.length === 0) &&
      !tooMany &&
      !noTags;
    if (!valid) {
      onChange(null);
      return;
    }
    onChange({
      instructions,
      questions: questions.map((draft) => ({
        tagId: draft.tag!.tagId,
        tagName: draft.tag!.name,
        ...(draft.recursive ? { recursive: true } : {}),
        ...(draft.text.trim() !== '' ? { text: draft.text.trim() } : {}),
      })),
      maxImageSize,
    });
  });

  function addQuestion() {
    questions.push({ tag: null, recursive: false, text: '' });
  }

  function removeQuestion(index: number) {
    questions.splice(index, 1);
  }
</script>

<div class="fields">
  <label>
    <span class="label">Instructions</span>
    <textarea rows="5" bind:value={instructions} aria-label="Instructions"></textarea>
  </label>
  <button
    type="button"
    class="text-button"
    onclick={() => (instructions = DEFAULT_DECISION_INSTRUCTIONS)}
  >
    Reset to default
  </button>

  <table class="question-table" aria-label="Questions">
    <thead>
      <tr>
        <th class="tag-column" scope="col">Tag</th>
        <th class="recursive-column" scope="col">Recursive</th>
        <th scope="col">Question text</th>
        <th class="actions-column" scope="col"><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each questions as draft, i (draft)}
        <tr>
          <td>
            <TagAutocompleteInput
              {libraryId}
              bind:selected={draft.tag}
              allowCreate={false}
              placeholder="Search tags"
              ariaLabel={`Question tag ${i + 1}`}
            />
          </td>
          <td class="recursive-cell">
            <input
              type="checkbox"
              bind:checked={draft.recursive}
              aria-label={`Recursive question ${i + 1}`}
            />
          </td>
          <td>
            <input
              type="text"
              bind:value={draft.text}
              placeholder={DEFAULT_QUESTION_TEXT}
              aria-label={`Text of question ${i + 1}`}
            />
          </td>
          <td class="actions-cell">
            <button
              type="button"
              class="text-button"
              aria-label={`Remove question ${i + 1}`}
              onclick={() => removeQuestion(i)}
            >
              Remove
            </button>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  <button type="button" class="text-button" onclick={addQuestion}>+ Add question</button>

  {#if expanded}
    {#each expanded.categoryErrors as message (message)}
      <p class="error" role="alert">{message}</p>
    {/each}
    {#if tooMany}
      <p class="error" role="alert">
        The questions expand to {expanded.tags.length} tags. One request may ask about at most {MAX_QUESTIONS}.
      </p>
    {/if}
    {#if noTags}
      <p class="error" role="alert">
        The questions have no tag to ask about: each category has no other tags under it.
      </p>
    {/if}
    {#if expanded.tags.length > 0}
      <details class="expanded">
        <summary>
          The job asks {expanded.tags.length}
          {expanded.tags.length === 1 ? 'question' : 'questions'} for each image
        </summary>
        <p aria-label="Question tags">{expanded.tags.map((tag) => tag.name).join(', ')}</p>
      </details>
    {/if}
  {/if}

  <label>
    <span class="label">Max image size (pixels, {MIN_IMAGE_SIDE} to {MAX_IMAGE_SIDE})</span>
    <input
      type="number"
      min={MIN_IMAGE_SIDE}
      max={MAX_IMAGE_SIDE}
      bind:value={maxImageSize}
      aria-label="Max image size"
    />
  </label>
  <p class="hint">
    The job sends one request for each image to the decision endpoint in Settings. The state of the
    request is the instructions, then the file metadata (the tags on the file, with their values and
    wiki), then the image. Each question asks if one tag applies. Recursive also asks about each tag
    under the tag; a category tag gives no question. The job adds the aliases and the wiki of the
    tag after the question text. In the question text, <code>{'{tag}'}</code>
    becomes the tag name. The job does not ask about a tag that the file has already. The thresholds in
    Settings decide which answers apply the tag and which go to review.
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

  .question-table {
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

  .recursive-column {
    width: 80px;
  }

  .recursive-cell,
  .actions-cell {
    text-align: center;
  }

  .actions-column {
    width: 72px;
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
