<script lang="ts">
  import Icon from '../lib/Icon.svelte';
  import {
    createTag,
    fetchLibraries,
    fetchTagGraph,
    removeTagParent,
    setTagComponent,
    setTagParent,
    type LibrarySummary,
    type TagGraph,
  } from '../lib/api';
  import {
    notifyRelationshipChanged,
    relationshipStamp,
    setActiveLibraryId,
  } from '../lib/contextmenu/contextmenu.svelte';
  import { currentPath, navigate } from '../lib/router.svelte';
  import EditTagModal from '../lib/tag/EditTagModal.svelte';
  import QuickTagModal from '../lib/tag/QuickTagModal.svelte';
  import TagGraphModal from '../lib/tagGraph/TagGraphModal.svelte';
  import TagGraphView from '../lib/tagGraph/TagGraphView.svelte';
  import { recall, remember } from '../lib/sessionState';
  import { browseView, type CategoryPath } from '../lib/tagGraph/browse';
  import TagBrowser from '../lib/tagGraph/TagBrowser.svelte';
  import TagManageInspector from '../lib/tagGraph/TagManageInspector.svelte';
  import TagDetailPage from './TagDetailPage.svelte';
  import { buildIndex, edgeKey, neighborhood, overview, wouldCycle } from '../lib/tagGraph/model';

  let { debounceMs = 200 }: { debounceMs?: number } = $props();

  /** The small graph shows at most this many tags when no tag is selected. */
  const CARD_OVERVIEW_CAP = 40;

  const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

  // ---- Library context: the page operates on the caller's first library ----

  let libraries = $state<LibrarySummary[] | null>(null);
  let librariesError = $state<string | null>(null);
  const library = $derived(libraries?.[0] ?? null);
  const canEdit = $derived(library?.permissions.canCreateTag ?? false);

  $effect(() => {
    fetchLibraries()
      .then((libs) => (libraries = libs))
      .catch((e) => (librariesError = errorMessage(e)));
  });

  $effect(() => {
    setActiveLibraryId(library?.library_id ?? null);
  });

  // ---- Tag graph: loaded in full, and loaded again after each change ----

  let graph = $state<TagGraph | null>(null);
  let graphError = $state<string | null>(null);
  let graphRequest = 0;

  $effect(() => {
    const lib = library;
    void relationshipStamp();
    if (!lib) return;
    const request = ++graphRequest;
    fetchTagGraph(lib.library_id)
      .then((result) => {
        if (request !== graphRequest) return;
        graph = result;
        graphError = null;
      })
      .catch((e) => {
        if (request === graphRequest) graphError = errorMessage(e);
      });
  });

  const index = $derived(buildIndex(graph));

  // ---- Browse state ----

  /** The selected tag is in the path (`/tags/:id`), so links to a tag open it here and
   *  Back and Forward move between tags. */
  const routeTagId = $derived.by(() => {
    const match = /^\/tags\/([1-9]\d*)$/.exec(currentPath());
    return match ? Number(match[1]) : null;
  });

  /** The view stays in memory when the user goes to another page and comes back. */
  const MEMORY_KEY = 'manage-tags';
  const saved = recall(MEMORY_KEY, {
    focusId: null as number | null,
    depth: 2,
    showComponents: true,
    showRelated: true,
    graphOpen: false,
    query: '',
    category: [] as CategoryPath,
  });
  let focusId = $state<number | null>(saved.focusId);
  let depth = $state(saved.depth);
  let showComponents = $state(saved.showComponents);
  let showRelated = $state(saved.showRelated);
  let graphOpen = $state(saved.graphOpen);
  let query = $state(saved.query);
  /** The page opens on the full tree ("/"), with the categories closed. */
  let category = $state<CategoryPath>(saved.category);
  $effect(() => {
    remember(MEMORY_KEY, {
      focusId,
      depth,
      showComponents,
      showRelated,
      graphOpen,
      query,
      category: $state.snapshot(category) as CategoryPath,
    });
  });
  let browser = $state<TagBrowser>();

  const selected = $derived(
    routeTagId !== null && (graph === null || index.nodes.has(routeTagId)) ? routeTagId : null,
  );
  const browsed = $derived(browseView(index, category, query, null, 0));
  const matches = $derived(browsed.kind === 'tree' ? browsed.matches : null);
  /** The small graph: the tags next to the selected tag, else the most connected tags. */
  const cardGraph = $derived(
    selected !== null && index.nodes.has(selected)
      ? { ids: neighborhood(index, selected, 1, showComponents, showRelated), hidden: 0 }
      : overview(index, CARD_OVERVIEW_CAP, showComponents, showRelated),
  );
  const nameOf = (id: number) => index.nodes.get(id)?.name ?? `#${id}`;

  function selectTag(id: number, options: { reveal?: boolean } = {}) {
    navigate(`/tags/${id}`);
    if (options.reveal) browser?.reveal(id);
  }

  function openGraph() {
    focusId = selected;
    graphOpen = true;
  }

  // Show the tag of the path in the tree when the page opens on it.
  let revealed: number | null = null;
  $effect(() => {
    const id = selected;
    const b = browser;
    if (id === null || !b || id === revealed || !index.nodes.has(id)) return;
    revealed = id;
    b.reveal(id);
  });

  // ---- Writes ----

  let busy = $state(false);
  let actionError = $state<string | null>(null);

  async function run(action: () => Promise<unknown>): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = null;
    try {
      await action();
    } catch (e) {
      actionError = errorMessage(e);
    } finally {
      busy = false;
      notifyRelationshipChanged();
    }
  }

  /** The choice shown after the user drops one tag on another. */
  let linkMenu = $state<{ sourceId: number; targetId: number; x: number; y: number } | null>(null);

  const linkState = $derived.by(() => {
    if (!linkMenu) return null;
    const { sourceId, targetId } = linkMenu;
    const parents = index.parents.get(sourceId) ?? [];
    return {
      cycle: wouldCycle(index, sourceId, targetId),
      isParent: parents.includes(targetId),
      onlyParent: parents.length === 1 && parents[0] === targetId,
      isComponent: (index.components.get(targetId) ?? []).includes(sourceId),
    };
  });

  function openLinkMenu(sourceId: number, targetId: number, x: number, y: number) {
    if (canEdit && sourceId !== targetId) linkMenu = { sourceId, targetId, x, y };
  }

  function removeAllParents(libraryId: number, tagId: number, keep?: number) {
    return (async () => {
      for (const parent of index.parents.get(tagId) ?? []) {
        if (parent !== keep) await removeTagParent(libraryId, tagId, parent);
      }
    })();
  }

  function applyLink(kind: 'move' | 'parent' | 'component') {
    const lib = library;
    const link = linkMenu;
    linkMenu = null;
    if (!lib || !link) return;
    const { sourceId, targetId } = link;
    const libraryId = lib.library_id;
    void run(async () => {
      if (kind === 'parent') return setTagParent(libraryId, sourceId, targetId);
      if (kind === 'component') return setTagComponent(libraryId, targetId, sourceId);
      // Move: add the new parent first, so that a rejected parent leaves the tag as it was.
      const hadPrimary = (index.parents.get(sourceId) ?? []).some(
        (parent) => parent !== targetId && index.edges.get(edgeKey(sourceId, parent))?.primary,
      );
      await setTagParent(libraryId, sourceId, targetId, hadPrimary ? { primary: true } : {});
      await removeAllParents(libraryId, sourceId, targetId);
    }).then(() => selectTag(sourceId, { reveal: true }));
  }

  function makeRoot(sourceId: number) {
    const lib = library;
    if (!lib || !canEdit) return;
    void run(() => removeAllParents(lib.library_id, sourceId));
  }

  // ---- Modals ----

  let editOpen = $state(false);
  /** Parent of the tag to create; `null` creates a root tag; `undefined` means closed. */
  let newTagParent = $state<number | null | undefined>(undefined);

  async function onCreateTag(alias: string, color: string | null): Promise<void> {
    const lib = library;
    if (!lib) throw new Error('No library selected');
    const parentId = newTagParent ?? undefined;
    const detail = await createTag(lib.library_id, { alias, color, parentId });
    newTagParent = undefined;
    graph = await fetchTagGraph(lib.library_id);
    selectTag(detail.tag.tag_id, { reveal: true });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && linkMenu) {
      // Close the menu only, not the graph modal under it.
      linkMenu = null;
      event.preventDefault();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="manage-layout">
  {#if librariesError}
    <p class="placeholder">{librariesError}</p>
  {:else if libraries === null}
    <p class="placeholder">Loading library…</p>
  {:else if library === null}
    <p class="placeholder">Create a library first to manage its tags.</p>
  {:else if graph === null}
    <p class="placeholder" class:error={graphError !== null}>{graphError ?? 'Loading tags…'}</p>
  {:else}
    <aside class="tree-panel" aria-label="Tags">
      <TagBrowser
        bind:this={browser}
        bind:query
        bind:category
        {index}
        {debounceMs}
        selectedId={selected}
        {canEdit}
        categoriesOpen={false}
        onTagClick={(tag) => selectTag(tag.tagId)}
        onLink={openLinkMenu}
        onMakeRoot={makeRoot}
      >
        {#snippet toolbar()}
          <div class="tree-head">
            <span>
              {matches ? `${matches.size} of ${index.nodes.size}` : index.nodes.size}
              {index.nodes.size === 1 ? 'tag' : 'tags'}
            </span>
            {#if canEdit}
              <button type="button" class="new-tag" onclick={() => (newTagParent = null)}>
                <Icon name="plus" size={12} /> New tag
              </button>
            {/if}
          </div>
        {/snippet}
      </TagBrowser>
    </aside>

    <section class="center" aria-label="Selected tag">
      {#if selected !== null}
        {#key selected}
          <TagDetailPage id={selected} libraryId={library.library_id} {debounceMs} />
        {/key}
      {:else}
        <div class="no-selection">
          <p>Select a tag in the list or the graph to see its wiki, aliases, and relationships.</p>
        </div>
      {/if}
    </section>

    <aside class="rail" aria-label="Tag relationships">
      <div class="graph-card">
        <div class="card-head">
          <span class="scope">
            {#if selected !== null}
              Around <strong>{nameOf(selected)}</strong>
            {:else}
              Relationships
              {#if cardGraph.hidden > 0}
                <span class="dim">· {cardGraph.ids.length} of {index.nodes.size}</span>
              {/if}
            {/if}
          </span>
          <button
            type="button"
            class="expand"
            aria-label="Show full graph"
            title="Show the full graph"
            onclick={openGraph}
          >
            <Icon name="arrows-pointing-out" size={14} />
          </button>
        </div>
        <div class="mini-graph">
          <TagGraphView
            {index}
            ids={cardGraph.ids}
            selectedId={selected}
            focusId={selected}
            {matches}
            {showComponents}
            {showRelated}
            {canEdit}
            onSelect={(id) => selectTag(id, { reveal: true })}
            onFocus={(id) => {
              selectTag(id, { reveal: true });
              openGraph();
            }}
            onLink={openLinkMenu}
          />
        </div>
      </div>

      {#if selected !== null}
        <TagManageInspector
          {index}
          tagId={selected}
          libraryId={library.library_id}
          {canEdit}
          {busy}
          {run}
          onSelect={(id) => selectTag(id, { reveal: true })}
          onEdit={() => (editOpen = true)}
          onNewChild={() => (newTagParent = selected)}
        />
      {/if}
    </aside>
  {/if}
</div>

{#if graphOpen && graph !== null}
  <TagGraphModal
    {index}
    selectedId={selected}
    bind:focusId
    bind:depth
    bind:showComponents
    bind:showRelated
    {matches}
    {canEdit}
    onSelect={(id) => selectTag(id, { reveal: true })}
    onLink={openLinkMenu}
    onClose={() => (graphOpen = false)}
  />
{/if}

{#if linkMenu && linkState}
  {@const source = nameOf(linkMenu.sourceId)}
  {@const target = nameOf(linkMenu.targetId)}
  <div class="link-backdrop" role="presentation" onclick={() => (linkMenu = null)}></div>
  <div
    class="link-menu"
    role="menu"
    aria-label="Change relationship"
    style:left="{Math.min(linkMenu.x, window.innerWidth - 300)}px"
    style:top="{Math.min(linkMenu.y, window.innerHeight - 190)}px"
  >
    <p><strong>{source}</strong> → <strong>{target}</strong></p>
    <button
      type="button"
      role="menuitem"
      disabled={linkState.cycle || linkState.onlyParent}
      onclick={() => applyLink('move')}
    >
      Move under {target}
      <span>Replace all parents of {source}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={linkState.cycle || linkState.isParent}
      onclick={() => applyLink('parent')}
    >
      Add {target} as a parent
      <span>Keep the other parents of {source}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={linkState.isComponent}
      onclick={() => applyLink('component')}
    >
      Add as a component of {target}
      <span>{source} comes along when {target} is applied</span>
    </button>
    {#if linkState.cycle}
      <p class="dim">{target} is a descendant of {source}, so it cannot be a parent.</p>
    {/if}
    <button type="button" role="menuitem" onclick={() => (linkMenu = null)}>Cancel</button>
  </div>
{/if}

{#if (actionError || graphError) && graph !== null}
  <p class="sticky-error" role="alert">{actionError ?? graphError}</p>
{/if}

{#if newTagParent !== undefined}
  <QuickTagModal
    onCreate={onCreateTag}
    onCancel={() => (newTagParent = undefined)}
    parentName={newTagParent === null ? undefined : nameOf(newTagParent)}
  />
{/if}

{#if editOpen && selected !== null && library}
  {#key selected}
    <EditTagModal
      tagId={selected}
      tagName={nameOf(selected)}
      libraryId={library.library_id}
      onClose={() => (editOpen = false)}
    />
  {/key}
{/if}

<style lang="scss">
  @use '../styles/variables' as *;

  .manage-layout {
    display: flex;
    align-items: stretch;
    height: 100vh;
  }

  .placeholder {
    margin: 0;
    padding: 16px;
    font-size: 13px;
    color: $color-text-dim;

    &.error {
      color: $color-error;
    }
  }

  .tree-panel {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    width: 300px;
    min-height: 0;
    padding: 12px 0 0;
    background: $color-sidebar-bg;

    > :global(.tag-browser) > :global(.category-box),
    > :global(.tag-browser) > :global(.tag-search) {
      margin: 0 12px;
    }
  }

  .tree-head {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    font-size: 11px;
    color: $color-text-dim;
  }

  .new-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    color: $color-text-inactive;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
    }
  }

  .center {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: $color-shell-bg;

    > :global(.tag-detail-page) {
      flex: 1;
    }
  }

  .no-selection {
    padding: 20px;
    font-size: 13px;
    color: $color-text-dim;

    p {
      margin: 0;
    }
  }

  .rail {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    width: 320px;
    min-height: 0;
    overflow-y: auto;
    background: $color-sidebar-bg;
  }

  .graph-card {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    margin: 12px 12px 0;
    overflow: hidden;
    background: $color-shell-bg;
    border: 1px solid $color-border;
    border-radius: 2px;
  }

  .card-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 10px;
    font-size: 12px;
    color: $color-text-inactive;
    border-bottom: 1px solid $color-border;

    strong {
      color: $color-text-strong;
    }
  }

  .scope {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .expand {
    display: inline-flex;
    margin-left: auto;
    padding: 4px;
    color: $color-text-dim;
    background: none;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
      background: $color-chip-bg;
    }
  }

  .mini-graph {
    display: flex;
    flex-direction: column;
    height: 220px;
  }

  .dim {
    color: $color-text-dim;
  }

  .link-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
  }

  .link-menu {
    position: fixed;
    z-index: 91;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 280px;
    padding: 8px;
    background: $color-panel-bg;
    border: 1px solid $color-border;
    border-radius: 2px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 50%);

    p {
      margin: 0;
      padding: 4px 8px;
      font-size: 12px;
      color: $color-text-inactive;
    }

    button {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 6px 8px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      text-align: left;
      background: transparent;
      border: 0;
      border-radius: 2px;
      cursor: pointer;

      span {
        font-size: 11px;
        color: $color-text-dim;
      }

      &:hover:not(:disabled) {
        background: $color-chip-bg;
      }

      &:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }
    }
  }

  .sticky-error {
    position: fixed;
    right: 12px;
    bottom: 12px;
    z-index: 50;
    margin: 0;
    max-width: 420px;
    padding: 10px 12px;
    font-size: 12px;
    color: $color-error;
    background: $color-panel-bg;
    border-radius: 2px;
  }
</style>
