<script lang="ts">
  import type { Snippet } from 'svelte';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from '../Icon.svelte';
  import SuggestionList from '../suggest/SuggestionList.svelte';
  import { handleSuggestionKey, optionId } from '../suggest/keys';
  import { tagColorSpec } from '../tagColors';
  import type { TagCounts, TagGraphNode } from '../api';
  import {
    browseView,
    categoryPathOf,
    categorySuggestions,
    categoryText,
    parseCategoryText,
    pickCategory,
    revealPlan,
    type CategoryPath,
  } from './browse';
  import { treeRows, type TagGraphIndex, type TreeRow } from './model';
  import TagTreeView from './TagTreeView.svelte';

  let {
    index,
    counts,
    countsLabel = 'in this view',
    selectedId = null,
    canEdit = false,
    markOf,
    onTagClick,
    openCategoryOnClick = false,
    categoriesOpen = true,
    onLink,
    onMakeRoot,
    query = $bindable(''),
    category = $bindable(null),
    debounceMs = 200,
    rankLimit = 60,
    toolbar,
    footer,
  }: {
    index: TagGraphIndex;
    /** The counts in the current view or selection. Omit it on a page with no view. */
    counts?: TagCounts | null;
    /** What `counts` cover, for the heading of the common tags. */
    countsLabel?: string;
    selectedId?: number | null;
    canEdit?: boolean;
    markOf?: (tag: TagGraphNode) => 'included' | 'excluded' | undefined;
    onTagClick: (tag: TagGraphNode, event: MouseEvent | KeyboardEvent) => void;
    /** A click on a category row shows the tags in the category, not `onTagClick`. */
    openCategoryOnClick?: boolean;
    /** Category rows are open by default. Set it to false to close them by default. */
    categoriesOpen?: boolean;
    onLink?: (sourceId: number, targetId: number, x: number, y: number) => void;
    onMakeRoot?: (sourceId: number) => void;
    /** The search text after the debounce. */
    query?: string;
    /** The chosen category path (see `CategoryPath`). */
    category?: CategoryPath;
    debounceMs?: number;
    rankLimit?: number;
    /** Shows between the search box and the tag list. */
    toolbar?: Snippet;
    /** Shows below the tag list. */
    footer?: Snippet;
  } = $props();

  const uid = $props.id();
  const listId = `category-suggestions-${uid}`;

  // ---- Search: debounced into `query` ----

  let draft = $state(query);

  $effect(() => {
    const q = draft;
    const timer = setTimeout(() => (query = q), debounceMs);
    return () => clearTimeout(timer);
  });

  // ---- Category path box ----

  // svelte-ignore state_referenced_locally
  let pathText = $state(categoryText(index, category));
  let pathFocused = $state(false);
  let listOpen = $state(false);
  let active = $state(-1);
  let pathInput = $state<HTMLInputElement>();

  type Suggestion = number | 'all';
  const suggestions = $derived.by((): Suggestion[] => {
    if (!listOpen) return [];
    const ids = categorySuggestions(index, pathText).slice(0, 10);
    return pathText.trim() === '' ? ['all', ...ids] : ids;
  });
  const pathInvalid = $derived(!parseCategoryText(index, pathText).valid);

  function setCategory(path: CategoryPath) {
    category = path;
    pathText = categoryText(index, path);
  }

  function onPathInput(text: string) {
    pathText = text;
    listOpen = true;
    active = -1;
    if (text.trim() === '') category = null;
    else {
      const parsed = parseCategoryText(index, text);
      category = parsed.path;
    }
  }

  function pick(item: Suggestion) {
    if (item === 'all') {
      pathText = '/';
      category = [];
    } else {
      pathText = pickCategory(index, pathText, item);
      category = parseCategoryText(index, pathText).path;
    }
    active = -1;
    void tick().then(() => pathInput?.focus());
  }

  /** Enter with no highlighted row: a last segment that names a category completes it. */
  function commitPath() {
    const parsed = parseCategoryText(index, pathText);
    const partial = parsed.partial.trim();
    if (parsed.valid && partial !== '') {
      const exact = categorySuggestions(index, pathText).find(
        (id) => index.nodes.get(id)?.name.toLowerCase() === partial.toLowerCase(),
      );
      if (exact !== undefined) {
        pick(exact);
        return;
      }
    }
    listOpen = false;
  }

  function onPathKeydown(event: KeyboardEvent) {
    const used = handleSuggestionKey(event, {
      count: suggestions.length,
      active,
      setActive: (i) => (active = i),
      pick: (i) => pick(suggestions[i]!),
      dismiss: () => (listOpen = false),
    });
    if (!used && event.key === 'Enter') {
      event.preventDefault();
      commitPath();
    }
  }

  function onPathBlur() {
    pathFocused = false;
    listOpen = false;
    pathText = categoryText(index, category);
  }

  // Shows the path of a category that changed from outside, when the user does not type.
  $effect(() => {
    const text = categoryText(index, category);
    if (!pathFocused) pathText = text;
  });

  function suggestionName(item: Suggestion): string {
    return item === 'all' ? 'All tags' : (index.nodes.get(item)?.name ?? `#${item}`);
  }

  // ---- The list: common tags, or the tree ----

  /** Row keys whose open state differs from the default. Categories are open by default,
   *  unless `categoriesOpen` is false. */
  const toggled = new SvelteSet<string>();
  const isOpen = (key: string, tagId: number) =>
    (categoriesOpen && (index.nodes.get(tagId)?.isCategory ?? false)) !== toggled.has(key);

  function toggle(key: string) {
    if (toggled.has(key)) toggled.delete(key);
    else toggled.add(key);
  }

  const view = $derived(browseView(index, category, query, counts ?? null, rankLimit));
  const rows = $derived.by((): TreeRow[] => {
    if (view.kind === 'ranked') {
      return view.ids.map((tagId) => ({
        key: `rank/${tagId}`,
        tagId,
        depth: 0,
        childCount: 0,
        expanded: false,
      }));
    }
    return treeRows(index, isOpen, view.visible, { roots: view.roots, rootKey: view.rootKey });
  });

  const heading = $derived.by(() => {
    if (view.kind !== 'ranked') return null;
    return counts === undefined ? 'Most used tags' : `Most used tags ${countsLabel}`;
  });

  const currentCategory = $derived(
    category && category.length > 0
      ? (index.nodes.get(category[category.length - 1]!) ?? null)
      : null,
  );

  function onSelect(tagId: number, event: MouseEvent | KeyboardEvent) {
    const tag = index.nodes.get(tagId);
    if (!tag) return;
    if (tag.isCategory && openCategoryOnClick) setCategory(categoryPathOf(index, tagId));
    else onTagClick(tag, event);
  }

  let listEl = $state<HTMLElement>();

  /** Shows the row of `tagId`: opens its parents, changes the category when the tag is not
   *  in it, and scrolls the row into view. */
  export function reveal(tagId: number) {
    const plan = revealPlan(index, tagId, category);
    const samePath =
      category !== null &&
      category.length === plan.path.length &&
      category.every((id, i) => id === plan.path[i]);
    if (!samePath) setCategory(plan.path);
    for (const key of plan.keys) {
      const id = Number(key.slice(key.lastIndexOf('/') + 1));
      if (!isOpen(key, id)) toggle(key);
    }
    void tick().then(() =>
      listEl?.querySelector(`[data-row-tag="${tagId}"]`)?.scrollIntoView?.({ block: 'nearest' }),
    );
  }
</script>

<div class="tag-browser">
  <div class="category-box" class:invalid={pathInvalid} class:chosen={category !== null}>
    <span
      class="swatch"
      style:background-color={currentCategory
        ? tagColorSpec(currentCategory.color).fill
        : undefined}
    ></span>
    <input
      bind:this={pathInput}
      type="text"
      placeholder="Category (type / for all tags)"
      aria-label="Category"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={suggestions.length > 0}
      aria-controls={listId}
      aria-activedescendant={suggestions.length > 0 && active >= 0
        ? optionId(listId, active)
        : undefined}
      spellcheck="false"
      value={pathText}
      oninput={(event) => onPathInput(event.currentTarget.value)}
      onfocus={() => {
        pathFocused = true;
        listOpen = true;
      }}
      onblur={onPathBlur}
      onkeydown={onPathKeydown}
    />
    {#if category !== null || pathText !== ''}
      <button
        type="button"
        class="clear"
        aria-label="Clear category"
        onmousedown={(event) => event.preventDefault()}
        onclick={() => setCategory(null)}
      >
        <Icon name="x-mark" size={12} />
      </button>
    {/if}
    {#if suggestions.length > 0}
      <SuggestionList
        id={listId}
        items={suggestions}
        key={(item) => String(item)}
        {active}
        ariaLabel="Category suggestions"
        onActivate={(i) => (active = i)}
        onPick={(item) => pick(item)}
      >
        {#snippet row(item)}
          {#if item === 'all'}
            <Icon name="tag" size={12} />
          {:else}
            <span
              class="dot"
              style:background-color={tagColorSpec(index.nodes.get(item)?.color).fill}
            ></span>
          {/if}
          <span class="text">{suggestionName(item)}</span>
        {/snippet}
      </SuggestionList>
    {/if}
  </div>

  <div class="tag-search">
    <Icon name="magnifying-glass" size={14} />
    <input
      type="text"
      placeholder={currentCategory ? `Search in ${currentCategory.name}` : 'Search tags'}
      aria-label="Search tags"
      spellcheck="false"
      bind:value={draft}
    />
  </div>

  {@render toolbar?.()}

  <div class="list" bind:this={listEl}>
    {#if heading}
      <p class="heading">{heading}</p>
    {/if}
    <TagTreeView
      {index}
      {rows}
      {selectedId}
      {canEdit}
      {counts}
      matches={view.kind === 'tree' ? view.matches : null}
      flat={view.kind === 'ranked'}
      markOf={markOf
        ? (tagId) => {
            const tag = index.nodes.get(tagId);
            return tag ? markOf(tag) : undefined;
          }
        : undefined}
      {onSelect}
      onToggle={toggle}
      onOpenCategory={(id) => setCategory(categoryPathOf(index, id))}
      {onLink}
      {onMakeRoot}
    />
  </div>

  {@render footer?.()}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .tag-browser {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
  }

  .category-box,
  .tag-search {
    position: relative;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0 10px;
    color: $color-text-dim;
    background: $color-chip-bg;
    border-radius: 2px;

    input {
      flex: 1;
      min-width: 0;
      padding: 7px 0;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      background: transparent;
      border: 0;
      outline: none;

      &::placeholder {
        color: $color-text-dim;
      }
    }
  }

  .category-box {
    &.chosen input {
      font-weight: 600;
    }

    &.invalid {
      outline: 1px solid $color-error;
    }
  }

  .swatch {
    flex-shrink: 0;
    width: 3px;
    height: 16px;
    background: $color-border;
    border-radius: 1px;
  }

  .dot {
    flex-shrink: 0;
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }

  .clear {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    color: $color-text-dim;
    background: none;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
      background: $color-border;
    }
  }

  .list {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .heading {
    flex-shrink: 0;
    margin: 0;
    padding: 0 4px 4px;
    font-size: 11px;
    color: $color-text-dim;
  }
</style>
