<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../Icon.svelte';
  import SuggestionList from '../suggest/SuggestionList.svelte';
  import TagSuggestionRow from '../suggest/TagSuggestionRow.svelte';
  import { handleSuggestionKey, optionId } from '../suggest/keys';
  import { autocompleteQuery, type AutocompleteResult, type Completion } from '../api';

  let {
    libraryId,
    value = $bindable(''),
    debounceMs = 300,
  }: {
    libraryId: number;
    value?: string;
    debounceMs?: number;
  } = $props();

  /** Suggestions for the current draft; null hides the dropdown. */
  let result = $state<AutocompleteResult | null>(null);
  let active = $state(0);
  /** A draft whose dropdown the user dismissed (applied or escaped) stays closed until it changes. */
  let dismissed = $state('');
  /** The last draft the user typed. A draft that the page set (a Browse shortcut) gets no
   *  suggestions, because the user is not in the input. */
  let typed = '';

  let input = $state<HTMLInputElement | null>(null);
  const uid = $props.id();
  const listId = `file-search-${uid}`;

  const completions = $derived(result?.completions ?? []);
  const open = $derived(completions.length > 0);

  let request = 0;

  $effect(() => {
    const lib = libraryId;
    const draft = value;
    const timer = setTimeout(() => {
      if (!draft.trim() || draft === dismissed || draft !== typed) {
        result = null;
        return;
      }
      const id = ++request;
      autocompleteQuery(lib, draft, 10)
        .then((res) => {
          if (id !== request || value !== draft) return;
          result = res;
          active = 0;
        })
        .catch(() => {
          // Autocomplete is best-effort; keep whatever list is showing.
        });
    }, debounceMs);
    return () => clearTimeout(timer);
  });

  /** Replaces the current identifier (the from/to span) with the picked completion. */
  function apply(completion: Completion) {
    const res = result;
    if (!res) return;
    const next = value.slice(0, res.from) + completion.text + value.slice(res.to);
    const caret = res.from + completion.text.length;
    value = dismissed = next;
    result = null;
    void tick().then(() => {
      input?.focus();
      input?.setSelectionRange(caret, caret);
    });
  }

  /** A completion as the user reads it: without the quotes that the query needs. */
  const unquote = (text: string) => text.replace(/^"(.*)"$/s, '$1').replace(/\\(["\\])/g, '$1');

  function onKeydown(event: KeyboardEvent) {
    handleSuggestionKey(event, {
      count: open ? completions.length : 0,
      active,
      setActive: (i) => (active = i),
      pick: (i) => apply(completions[i]!),
      dismiss: () => {
        dismissed = value;
        result = null;
      },
    });
  }
</script>

<div class="search-input">
  <Icon name="magnifying-glass" size={14} />
  <input
    bind:this={input}
    type="text"
    placeholder="Search files, tags, or notes"
    aria-label="Search files"
    role="combobox"
    aria-autocomplete="list"
    aria-expanded={open}
    aria-controls={listId}
    aria-activedescendant={open ? optionId(listId, active) : undefined}
    spellcheck="false"
    bind:value
    oninput={(event) => (typed = event.currentTarget.value)}
    onkeydown={onKeydown}
    onfocus={() => (dismissed = '')}
    onblur={() => (result = null)}
  />
  {#if open}
    <SuggestionList
      id={listId}
      items={completions}
      key={(c) => `${c.kind}:${c.text}`}
      {active}
      ariaLabel="Search suggestions"
      onActivate={(i) => (active = i)}
      onPick={(c) => apply(c)}
    >
      {#snippet row(completion)}
        {#if completion.kind === 'tag'}
          <TagSuggestionRow
            name={completion.primary ?? unquote(completion.text)}
            color={completion.color ?? null}
            alias={completion.primary ? unquote(completion.text) : null}
            parentName={completion.parent}
            fileCount={completion.fileCount ?? 0}
          />
        {:else}
          <span class="text">{completion.text}</span>
          <span class="meta">{completion.kind}</span>
        {/if}
      {/snippet}
    </SuggestionList>
  {/if}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .search-input {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 36px;
    padding: 0 10px;
    color: $color-text-dim;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;

    input {
      flex: 1;
      min-width: 0;
      padding: 0;
      font-family: inherit;
      font-size: 13px;
      color: $color-text-strong;
      background: transparent;
      border: 0;
      outline: none;

      &::placeholder {
        color: $color-text-dim;
      }
    }

    &:focus-within {
      background: $color-border;
    }
  }
</style>
