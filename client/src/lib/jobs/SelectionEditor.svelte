<script lang="ts">
  import { untrack } from 'svelte';
  import type { SavedSelection, SelectionSupport } from '../api';

  type Choice = 'whole' | 'folders' | 'none';

  let {
    support,
    value,
    onChange,
  }: {
    support: SelectionSupport;
    value: SavedSelection | null;
    onChange: (selection: SavedSelection | null, valid: boolean) => void;
  } = $props();

  const initialValue = untrack(() => value);

  function startingChoice(selection: SavedSelection | null): Choice {
    const directories = selection?.directories ?? [];
    if (directories.length === 0) return support.files ? 'none' : 'whole';
    if (directories.length === 1 && directories[0] === '.') return 'whole';
    return 'folders';
  }

  function lines(text: string): string[] {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
  }

  function hasUnsafeSegment(line: string): boolean {
    return line.startsWith('/') || line.split(/[\\/]/).includes('..');
  }

  let choice = $state<Choice>(startingChoice(initialValue));
  const initialDirectories = initialValue?.directories ?? [];
  let foldersText = $state(
    initialDirectories.length === 1 && initialDirectories[0] === '.'
      ? ''
      : initialDirectories.join('\n'),
  );
  let ignoreText = $state((initialValue?.ignorePaths ?? []).join('\n'));
  const ignorePlaceholder = 'One pattern per line, e.g.\n*.tmp\nThumbs.db\nnode_modules';

  const valid = $derived(
    choice !== 'folders' ||
      (lines(foldersText).length > 0 && !lines(foldersText).some(hasUnsafeSegment)),
  );

  $effect(() => {
    const directories = choice === 'whole' ? ['.'] : choice === 'folders' ? lines(foldersText) : [];
    const ignorePaths = lines(ignoreText);
    onChange(
      directories.length === 0 && ignorePaths.length === 0 ? null : { directories, ignorePaths },
      valid,
    );
  });
</script>

<fieldset class="default-selection">
  <legend>Default selection</legend>
  {#if support.directories}
    <label class="radio-row">
      <input type="radio" name="default-selection" value="whole" bind:group={choice} />
      <span>Whole library</span>
    </label>
    <label class="radio-row">
      <input type="radio" name="default-selection" value="folders" bind:group={choice} />
      <span>These folders</span>
    </label>
  {/if}
  {#if support.files}
    <label class="radio-row">
      <input type="radio" name="default-selection" value="none" bind:group={choice} />
      <span>No default (choose files when it runs)</span>
    </label>
  {/if}
</fieldset>

{#if choice === 'folders'}
  <label class="field">
    <span class="label">Folders</span>
    <textarea
      rows="3"
      bind:value={foldersText}
      placeholder="One folder per line"
      aria-label="Folders"></textarea>
  </label>
{/if}

<label class="field">
  <span class="label">Ignore list</span>
  <textarea
    rows="4"
    bind:value={ignoreText}
    placeholder={ignorePlaceholder}
    aria-label="Ignore list"></textarea>
  <span class="hint">
    Skips matching files and folders. A pattern matches a name or a library-relative path; use * for
    any characters.
  </span>
</label>

<style lang="scss">
  @use '../../styles/variables' as *;

  .default-selection {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    margin: 0;
    padding: 0;
    border: 0;

    legend {
      margin-bottom: $space-1;
      padding: 0;
      font-size: 11px;
      color: $color-text-dim;
    }
  }

  .radio-row {
    display: flex;
    align-items: center;
    gap: $space-2;
    font-size: 13px;
    color: $color-text-strong;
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

  textarea {
    width: 100%;
    padding: 10px 12px;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    font-family: inherit;
    resize: vertical;
  }

  textarea::placeholder {
    color: $color-text-dim;
  }

  .hint {
    font-size: 11px;
    color: $color-text-dim;
  }
</style>
