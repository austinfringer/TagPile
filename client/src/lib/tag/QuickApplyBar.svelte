<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../Icon.svelte';
  import SuggestionList from '../suggest/SuggestionList.svelte';
  import TagSuggestionRow from '../suggest/TagSuggestionRow.svelte';
  import { handleSuggestionKey, optionId } from '../suggest/keys';
  import { createTag, listTags, type BatchOp, type TagSummary } from '../api';
  import {
    buildOps,
    entryTagNames,
    isNumberText,
    nameKey,
    parseQuickApply,
    quickContext,
    quoteName,
    resolveTagIds,
    valueInsert,
    type QuickContext,
  } from './quickApply';

  /** The most ops in one batch call (`MAX_BATCH_OPS` on the server). */
  const MAX_OPS = 50;

  type Row =
    | { kind: 'tag'; tag: TagSummary }
    | { kind: 'create'; text: string }
    | { kind: 'number'; text: string }
    | { kind: 'text'; text: string };

  let {
    libraryId,
    canCreate,
    targetLabel,
    debounceMs = 150,
    onApply,
    onClose,
  }: {
    libraryId: number;
    /** Offer to create a tag that does not exist, and create it when the box is applied. */
    canCreate: boolean;
    /** What the box applies to, such as "3 files". */
    targetLabel: string;
    debounceMs?: number;
    /** Sends the ops. Throwing keeps the box open and shows the error. The parent closes the
     *  box when it resolves. */
    onApply: (ops: BatchOp[]) => Promise<void>;
    onClose: () => void;
  } = $props();

  let draft = $state('');
  let caret = $state(0);
  let input = $state<HTMLInputElement | null>(null);
  let tags = $state<TagSummary[]>([]);
  /** The context that `tags` belongs to, so stale results do not show. */
  let tagsFor = $state<string | null>(null);
  let active = $state(0);
  let dismissed = $state<string | null>(null);
  let applying = $state(false);
  let error = $state<string | null>(null);
  const uid = $props.id();
  const listId = `quick-apply-${uid}`;

  $effect(() => input?.focus());

  const context = $derived<QuickContext | null>(quickContext(draft.slice(0, caret)));
  const contextKey = $derived(context ? `${context.mode}:${context.from}:${context.partial}` : '');

  const isExact = (tag: TagSummary, text: string) =>
    nameKey(tag.name) === nameKey(text) || nameKey(tag.matchedAlias ?? '') === nameKey(text);

  const rows = $derived.by<Row[]>(() => {
    const c = context;
    if (!c || draft === dismissed) return [];
    const partial = c.partial.trim();
    if (!partial) return [];
    const found = tagsFor === contextKey ? tags : [];
    if (c.mode === 'tag') {
      const create =
        canCreate && tagsFor === contextKey && !found.some((tag) => isExact(tag, partial));
      return [
        ...found.map((tag): Row => ({ kind: 'tag', tag })),
        ...(create ? [{ kind: 'create', text: partial } as Row] : []),
      ];
    }
    // Values: the number and the text go above the tags, because they are more common.
    const typed: Row[] = [];
    if (!c.ref) {
      if (!c.quoted && isNumberText(c.partial)) typed.push({ kind: 'number', text: c.partial });
      typed.push({ kind: 'text', text: c.partial });
    }
    return [...typed, ...found.map((tag): Row => ({ kind: 'tag', tag }))];
  });
  const open = $derived(rows.length > 0);

  $effect(() => {
    const c = context;
    const key = contextKey;
    const partial = c?.partial.trim() ?? '';
    if (!c || !partial) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      listTags(libraryId, partial, { limit: 10 })
        .then((res) => {
          if (cancelled) return;
          tags = res.tags;
          tagsFor = key;
        })
        .catch(() => {
          // Autocomplete is best-effort.
        });
    }, debounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  // A new context starts on the first row.
  $effect(() => {
    void contextKey;
    active = 0;
  });

  function readCaret() {
    caret = input?.selectionStart ?? draft.length;
  }

  /** Replaces the context part with `text` and puts the caret after it. */
  async function replace(text: string, addSpace: boolean) {
    const c = context;
    if (!c) return;
    const after = draft.slice(caret);
    const space = addSpace && !/^\s/.test(after) ? ' ' : '';
    draft = draft.slice(0, c.from) + text + space + after;
    const at = c.from + text.length + space.length;
    caret = at;
    error = null;
    await tick();
    input?.setSelectionRange(at, at);
  }

  function pick(row: Row) {
    const c = context;
    if (!c) return;
    if (c.mode === 'tag') {
      if (row.kind === 'tag') void replace(quoteName(row.tag.name), false);
      else {
        // The new tag is made when the box is applied. Close the list for this text.
        void replace(quoteName(c.partial.trim()), false).then(() => (dismissed = draft));
      }
      return;
    }
    switch (row.kind) {
      case 'number':
        void replace(valueInsert({ kind: 'number', number: Number(row.text) }), true);
        break;
      case 'text':
        void replace(valueInsert({ kind: 'text', text: row.text }), true);
        break;
      case 'tag':
        void replace(valueInsert({ kind: 'tag', name: row.tag.name }), true);
        break;
    }
  }

  /** Finds the tag with this exact name or alias, or creates it when the user may. */
  async function resolveTag(name: string): Promise<number> {
    const res = await listTags(libraryId, name, { limit: 50 });
    const match =
      res.tags.find((tag) => nameKey(tag.name) === nameKey(name)) ??
      res.tags.find((tag) => isExact(tag, name));
    if (match) return match.tagId;
    if (!canCreate) throw new Error(`No tag “${name}”, and you cannot create tags.`);
    const detail = await createTag(libraryId, { alias: name });
    return detail.tag.tag_id;
  }

  async function apply() {
    if (applying) return;
    const parsed = parseQuickApply(draft);
    if ('error' in parsed) {
      error = parsed.error;
      return;
    }
    if (parsed.entries.length === 0) {
      onClose();
      return;
    }
    applying = true;
    error = null;
    try {
      const ids = await resolveTagIds(entryTagNames(parsed.entries), resolveTag);
      const ops = buildOps(parsed.entries, ids);
      if (ops.length > MAX_OPS)
        throw new Error(`Apply at most ${MAX_OPS} tags and values at once.`);
      await onApply(ops);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      applying = false;
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    // Enter applies the box; Tab picks a suggestion.
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void apply();
      return;
    }
    if (event.key === 'Escape' && !open) {
      event.preventDefault();
      onClose();
      return;
    }
    handleSuggestionKey(event, {
      count: open ? rows.length : 0,
      active,
      setActive: (i) => (active = i),
      pick: (i) => pick(rows[i]!),
      dismiss: () => (dismissed = draft),
      stopPropagation: true,
    });
  }

  const rowKey = (row: Row) => (row.kind === 'tag' ? `tag-${row.tag.tagId}` : row.kind);
</script>

<div
  class="overlay"
  role="presentation"
  onmousedown={(e) => e.target === e.currentTarget && onClose()}
>
  <div class="bar" role="dialog" aria-modal="true" aria-label="Quick apply">
    <div class="box">
      <Icon name="tag" size={14} />
      <input
        bind:this={input}
        type="text"
        placeholder="tag  tag:value  tag:#other-tag  tag:&quot;text&quot;"
        aria-label="Tags to apply"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(listId, active) : undefined}
        spellcheck="false"
        autocomplete="off"
        disabled={applying}
        bind:value={draft}
        oninput={() => {
          readCaret();
          error = null;
        }}
        onkeydown={onKeydown}
        onkeyup={readCaret}
        onclick={readCaret}
        onselect={readCaret}
      />
      {#if open}
        <SuggestionList
          id={listId}
          items={rows}
          key={rowKey}
          {active}
          ariaLabel="Quick apply suggestions"
          maxHeight={280}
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
            {:else if row.kind === 'create'}
              <Icon name="plus" size={12} />
              <span>Create <span class="text">“{row.text}”</span></span>
            {:else if row.kind === 'number'}
              <span>Add the number <span class="text">{row.text}</span></span>
            {:else}
              <span>Add the text <span class="text">“{row.text}”</span></span>
            {/if}
          {/snippet}
        </SuggestionList>
      {/if}
    </div>
    <p class="hint">
      {#if applying}
        Applying…
      {:else}
        Applies to {targetLabel}. Tab accepts a suggestion. Enter applies. Escape closes.
      {/if}
    </p>
    {#if error}
      <p class="error">{error}</p>
    {/if}
  </div>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 15vh;
    background: rgb(0 0 0 / 40%);
  }

  .bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: min(600px, calc(100vw - 32px));
    padding: 10px;
    background: $color-panel-bg;
    border-radius: 2px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 50%);
  }

  .box {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    padding: 0 10px;
    color: $color-text-dim;
    background: $color-chip-bg;
    border-radius: 2px;

    input {
      flex: 1;
      min-width: 0;
      padding: 8px 0;
      font-family: inherit;
      font-size: 14px;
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

  .hint,
  .error {
    margin: 0;
    font-size: 11px;
    color: $color-text-dim;
  }

  .error {
    color: $color-error;
  }
</style>
