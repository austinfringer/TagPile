<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../Icon.svelte';
  import TagChip from '../TagChip.svelte';
  import SuggestionList from '../suggest/SuggestionList.svelte';
  import TagSuggestionRow from '../suggest/TagSuggestionRow.svelte';
  import { handleSuggestionKey, optionId } from '../suggest/keys';
  import { createTag, listTags, type TagSummary } from '../api';
  import { showToast } from '../toast.svelte';

  export interface SelectedTag {
    tagId: number;
    name: string;
    color: string | null;
  }

  type Row = { kind: 'tag'; tag: TagSummary } | { kind: 'create'; text: string };

  let {
    libraryId,
    selected = $bindable<SelectedTag | null>(null),
    excludeTagId,
    disabled = false,
    allowCreate = true,
    debounceMs = 150,
    placeholder = 'Search tags',
    ariaLabel = 'Tag value',
    onSelect,
    onClear,
  }: {
    libraryId: number | null;
    selected?: SelectedTag | null;
    excludeTagId?: number;
    disabled?: boolean;
    /** Offer a "Create" row when no tag has the typed text as an alias. The new tag gets
     *  the server defaults and is then picked like any other tag. */
    allowCreate?: boolean;
    debounceMs?: number;
    placeholder?: string;
    ariaLabel?: string;
    onSelect?: (tag: SelectedTag) => void | Promise<void>;
    onClear?: () => void;
  } = $props();

  let query = $state('');
  let suggestions = $state<TagSummary[]>([]);
  /** The text the Create row offers, or null for no Create row. */
  let createText = $state<string | null>(null);
  let creating = $state(false);
  let active = $state(0);
  let dismissed = $state('');
  let input = $state<HTMLInputElement | null>(null);
  const uid = $props.id();
  const listId = `tag-autocomplete-${uid}`;

  const rows = $derived<Row[]>([
    ...suggestions.map((tag): Row => ({ kind: 'tag', tag })),
    ...(createText === null ? [] : [{ kind: 'create', text: createText } as Row]),
  ]);
  const open = $derived(selected === null && rows.length > 0);

  let request = 0;

  function clearSuggestions() {
    suggestions = [];
    createText = null;
  }

  $effect(() => {
    const lib = libraryId;
    const draft = query;
    const currentSelected = selected;
    const excluded = excludeTagId;
    const canCreate = allowCreate;
    const timer = setTimeout(() => {
      const trimmed = draft.trim();
      if (lib === null || currentSelected !== null || !trimmed || draft === dismissed) {
        clearSuggestions();
        return;
      }
      const id = ++request;
      listTags(lib, trimmed, { limit: 10 })
        .then((res) => {
          if (id !== request || query !== draft || selected !== null) return;
          const lower = trimmed.toLowerCase();
          // The server ranks the shortest matching alias first, so an exact match is in the
          // list when it exists. An excluded tag still counts: its alias is taken.
          const exact = res.tags.some(
            (tag) => tag.name.toLowerCase() === lower || tag.matchedAlias?.toLowerCase() === lower,
          );
          suggestions = res.tags.filter((tag) => tag.tagId !== excluded);
          createText = canCreate && !exact ? trimmed : null;
          active = 0;
        })
        .catch(() => {
          // Autocomplete is best-effort; keep whatever list is showing.
        });
    }, debounceMs);
    return () => clearTimeout(timer);
  });

  function choose(chosen: SelectedTag) {
    selected = chosen;
    query = '';
    dismissed = '';
    clearSuggestions();
    void onSelect?.(chosen);
  }

  async function create(text: string) {
    if (creating || libraryId === null) return;
    creating = true;
    try {
      const detail = await createTag(libraryId, { alias: text });
      const primary = detail.aliases.find((alias) => alias.is_primary === 1)?.text ?? text;
      choose({ tagId: detail.tag.tag_id, name: primary, color: detail.tag.color });
    } catch (e) {
      showToast(`Could not create tag “${text}”: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      creating = false;
    }
  }

  function pick(row: Row) {
    if (row.kind === 'create') void create(row.text);
    else choose({ tagId: row.tag.tagId, name: row.tag.name, color: row.tag.color });
  }

  function clear() {
    if (disabled) return;
    selected = null;
    query = '';
    dismissed = '';
    clearSuggestions();
    onClear?.();
    void tick().then(() => input?.focus());
  }

  function onKeydown(event: KeyboardEvent) {
    handleSuggestionKey(event, {
      count: open ? rows.length : 0,
      active,
      setActive: (i) => (active = i),
      pick: (i) => pick(rows[i]!),
      dismiss: () => {
        dismissed = query;
        clearSuggestions();
      },
      stopPropagation: true,
    });
  }
</script>

{#if selected !== null}
  <div class="selected-tag-box">
    <TagChip name={selected.name} color={selected.color} />
    <button type="button" class="clear-tag" aria-label="Clear tag" {disabled} onclick={clear}>
      <Icon name="x-mark" size={12} />
    </button>
  </div>
{:else}
  <div class="tag-autocomplete">
    <Icon name="magnifying-glass" size={14} />
    <input
      bind:this={input}
      type="text"
      {placeholder}
      aria-label={ariaLabel}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open ? optionId(listId, active) : undefined}
      spellcheck="false"
      {disabled}
      bind:value={query}
      onkeydown={onKeydown}
      onfocus={() => (dismissed = '')}
      onblur={clearSuggestions}
    />
    {#if open}
      <SuggestionList
        id={listId}
        items={rows}
        key={(row) => (row.kind === 'tag' ? row.tag.tagId : 'create')}
        {active}
        ariaLabel="Tag suggestions"
        maxHeight={200}
        onActivate={(i) => (active = i)}
        onPick={pick}
      >
        {#snippet row(row)}
          {#if row.kind === 'tag'}
            <TagSuggestionRow
              name={row.tag.name}
              color={row.tag.color}
              alias={row.tag.matchedAlias}
              parentName={row.tag.parentName}
              fileCount={row.tag.fileCount}
            />
          {:else}
            <Icon name="plus" size={12} />
            <span>Create <span class="text">“{row.text}”</span></span>
            {#if creating}<span class="meta">Creating…</span>{/if}
          {/if}
        {/snippet}
      </SuggestionList>
    {/if}
  </div>
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .selected-tag-box {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 4px 8px;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
  }

  .clear-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: auto;
    padding: 2px;
    color: $color-text-dim;
    background: transparent;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover:not(:disabled) {
      color: $color-text-strong;
      background: rgb(255 255 255 / 8%);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }

  .tag-autocomplete {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 0 10px;
    color: $color-text-dim;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;

    input {
      flex: 1;
      min-width: 0;
      padding: 6px 0;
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
