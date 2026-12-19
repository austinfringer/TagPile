<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import Button from '../Button.svelte';
  import { type FileSummary, type LibrarySummary, type TagGraphNode } from '../api';
  import { quoteTagName, setSort, sortOf, termMarks, toggleTag } from './query';
  import { createFolderMode } from '../folders/folderMode.svelte';
  import FolderView from '../folders/FolderView.svelte';
  import PathBar from '../folders/PathBar.svelte';
  import SlideshowViewer from './SlideshowViewer.svelte';
  import { clearFolderContext, setFolderContext } from '../contextmenu/contextmenu.svelte';
  import { createFileSearch } from '../fileSearch.svelte';
  import {
    addToSelection,
    clearSelection,
    isSelected,
    mostRecentSelection,
    select,
    selectedDirectories,
    selectionCount,
    selectionIds,
  } from '../selection.svelte';
  import FileSearchInput from '../tag/FileSearchInput.svelte';
  import FileTile from '../tag/FileTile.svelte';
  import GridControls, { PAGE_SIZES, TILE_SIZES, type TileSize } from '../tag/GridControls.svelte';
  import TagPalette from '../tag/TagPalette.svelte';
  import { clearTagStore } from '../tagStore.svelte';
  import { viewCountScope } from '../tagGraph/browse';
  import { buildIndex } from '../tagGraph/model';
  import { createTagCounts, createTagGraphLoader } from '../tagGraph/tagBrowserData.svelte';

  /** The Browse page body: the tag browser, the search box, the grid and folder views, the
   *  selection, and the viewer. The Browse page and `BrowseFilesModal` both show it.
   *  The selection is the shared one in `lib/selection.svelte.ts`. */
  let {
    library,
    debounceMs = 300,
    query = $bindable(''),
    onEscape,
  }: {
    library: LibrarySummary;
    debounceMs?: number;
    /** The search query in use (debounced). A folder selection uses it as a filter. */
    query?: string;
    /** Called on Escape when the selection is empty. */
    onEscape?: () => void;
  } = $props();

  let previousLibraryId: number | null = null;

  $effect(() => {
    const libraryId = library.library_id;
    // Tag and file ids are global rowids, so cached state must not leak across libraries.
    if (previousLibraryId !== null && previousLibraryId !== libraryId) {
      clearTagStore();
    }
    previousLibraryId = libraryId;
    files.reset();
    folders.reset();
    knownFiles.clear();
  });

  // ---- Tag shortcuts: the left panel shows the tag browser; a click changes the query ----

  const tagGraph = createTagGraphLoader({ libraryId: () => library.library_id });
  const tagIndex = $derived(buildIndex(tagGraph.graph));

  // ---- View settings: kept in the browser for the next visit ----

  const PREFS_KEY = 'tagpile.browse';

  function loadPrefs(): { tileSize: TileSize; pageSize: number } {
    let saved: { tileSize?: unknown; pageSize?: unknown } = {};
    try {
      saved = (JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') ?? {}) as typeof saved;
    } catch {
      // No storage, or bad data in it: use the defaults.
    }
    return {
      // The Browse page shows larger previews than the Tag page by default.
      tileSize: TILE_SIZES.find((size) => size === saved.tileSize) ?? 'large',
      pageSize: PAGE_SIZES.find((size) => size === saved.pageSize) ?? 24,
    };
  }

  const prefs = loadPrefs();
  let tileSize = $state<TileSize>(prefs.tileSize);
  let pageSize = $state(prefs.pageSize);

  $effect(() => {
    const value = JSON.stringify({ tileSize, pageSize });
    try {
      localStorage.setItem(PREFS_KEY, value);
    } catch {
      // No storage: the settings last until the page closes.
    }
  });

  // ---- File search: the search box drives the grid; the shortcuts edit its text ----

  let searchDraft = $state('');
  let searchQuery = $state('');
  /** Every file summary seen so far, keyed by id; the viewer shows selected files with it. */
  const knownFiles = new SvelteMap<number, FileSummary>();

  $effect(() => {
    const q = searchDraft.trim();
    const timer = setTimeout(() => (searchQuery = q), debounceMs);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    query = searchQuery;
  });

  /** Sets the query from a shortcut. The search starts immediately, without the debounce. */
  function setQuery(next: string) {
    searchDraft = next;
    searchQuery = next.trim();
  }

  const files = createFileSearch({
    libraryId: () => library.library_id,
    query: () => searchQuery,
    pageSize: () => pageSize,
    enabled: () => folders.mode === 'grid',
    onFiles: (loaded) => {
      for (const file of loaded) knownFiles.set(file.fileId, file);
    },
  });

  const folders = createFolderMode({
    libraryId: () => library.library_id,
    query: () => searchQuery,
    pageSize: () => pageSize,
    onFiles: (loaded) => {
      for (const file of loaded) knownFiles.set(file.fileId, file);
    },
  });

  const folderMode = $derived(folders.mode === 'folders');

  /** The counts in parentheses: the selection, else the folder on show, else the search results. */
  const countView = $derived(
    viewCountScope({
      query: searchQuery,
      folderPath: folderMode ? folders.path : null,
      fileIds: selectionIds(),
      directories: selectedDirectories(),
    }),
  );
  const tagCounts = createTagCounts({
    libraryId: () => library.library_id,
    scope: () => countView.scope,
  });

  // The context menu reads the folder view through this module state.
  $effect(() => {
    const lib = library;
    if (!folderMode) return;
    setFolderContext({
      libraryId: lib.library_id,
      path: folders.path,
      query: searchQuery,
      canTag: lib.permissions.canTagFiles,
      navigate: folders.navigate,
      refresh: folders.refresh,
    });
    return clearFolderContext;
  });
  const pageFiles = $derived(folderMode ? folders.pageFiles : (files.results?.files ?? []));

  const marks = $derived(termMarks(searchDraft));
  const markOf = (tag: TagGraphNode) => marks.get(quoteTagName(tag.name));

  const SORTS = [
    { value: '-modified_at', label: 'Newest change first' },
    { value: 'modified_at', label: 'Oldest change first' },
    { value: '-created_at', label: 'Newest file first' },
    { value: 'created_at', label: 'Oldest file first' },
    { value: '-size', label: 'Largest first' },
    { value: 'size', label: 'Smallest first' },
  ];

  const sort = $derived(sortOf(searchDraft));

  // ---- Selection and the viewer ----

  /** The files that the full-screen viewer shows, or null when it is closed. */
  let viewer = $state<{ fileIds: number[]; startIndex: number } | null>(null);

  function onTileClick(file: FileSummary, event: MouseEvent) {
    // The second click of a double-click opens the viewer; it does not change the selection.
    if (event.detail > 1) return;
    const ids = pageFiles.map((f) => f.fileId);
    const anchor = mostRecentSelection();
    const from = anchor === null ? -1 : ids.indexOf(anchor);
    const to = ids.indexOf(file.fileId);
    if (event.shiftKey && from >= 0) {
      // Shift-click selects the range from the last selected file to this file.
      addToSelection(from <= to ? ids.slice(from, to + 1) : ids.slice(to, from + 1).reverse());
    } else {
      select(file.fileId, event);
    }
  }

  function selectPage() {
    if (folderMode) folders.selectPage();
    else addToSelection(pageFiles.map((f) => f.fileId));
  }

  /** Opens the viewer on the files of the current page. */
  function viewPage(fileId?: number) {
    const fileIds = pageFiles.map((f) => f.fileId).filter((id, i, all) => all.indexOf(id) === i);
    if (fileIds.length === 0) return;
    viewer = {
      fileIds,
      startIndex: Math.max(0, fileId === undefined ? 0 : fileIds.indexOf(fileId)),
    };
  }

  /** Opens the viewer on the selection, or on the page when no file is selected. */
  async function view() {
    if (folderMode && selectedDirectories().length > 0) {
      // Folders in the selection: the server lists their files.
      const fileIds = await folders.resolveFileIds();
      if (fileIds.length > 0) viewer = { fileIds, startIndex: 0 };
      return;
    }
    const ids = selectionIds();
    if (ids.length > 0) viewer = { fileIds: [...ids], startIndex: 0 };
    else viewPage();
  }

  /** A tag click in the viewer: search for the tag and go back to the grid. */
  function searchForTag(name: string) {
    if (marks.get(quoteTagName(name)) !== 'included') setQuery(toggleTag(searchDraft, name));
    viewer = null;
  }

  function onKeydown(event: KeyboardEvent) {
    if (viewer !== null) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectPage();
    } else if (event.key === 'Escape') {
      if (selectionCount() > 0) clearSelection();
      else onEscape?.();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="browse-layout">
  <TagPalette
    index={tagIndex}
    loading={tagGraph.graph === null}
    counts={tagCounts.counts}
    countsLabel={countView.label}
    {debounceMs}
    hint="Click a tag to add it to the search. Shift-click to exclude it."
    {markOf}
    onTagClick={(tag, event) => setQuery(toggleTag(searchDraft, tag.name, event.shiftKey))}
  />

  <section class="center">
    <div class="omnisearch">
      <FileSearchInput libraryId={library.library_id} bind:value={searchDraft} {debounceMs} />
      <GridControls
        bind:mode={folders.mode}
        bind:tileSize
        bind:pageSize
        page={folderMode ? folders.listing.page : files.page}
        pageCount={folderMode
          ? folders.listing.results === null
            ? null
            : folders.listing.pageCount
          : files.results === null
            ? null
            : files.pageCount}
        onPage={folderMode ? folders.listing.goToPage : files.goToPage}
      >
        <label class="field">
          <span class="label">Sort</span>
          <select
            value={sort}
            onchange={(event) => setQuery(setSort(searchDraft, event.currentTarget.value))}
          >
            <option value="">Default</option>
            {#each SORTS as option (option.value)}
              <option value={option.value}>{option.label}</option>
            {/each}
          </select>
        </label>
        {#if folderMode}
          {#if folders.listing.results !== null}
            <span class="readout">
              {folders.listing.results.total}
              {folders.listing.results.total === 1 ? 'entry' : 'entries'}
            </span>
          {/if}
        {:else if files.results !== null}
          <span class="readout">
            {files.results.total}
            {files.results.total === 1 ? 'file' : 'files'}
          </span>
        {/if}
        {#if selectionCount() > 0}
          <span class="readout selected">{selectionCount()} selected</span>
        {/if}
        <Button
          label="Select page"
          disabled={folderMode ? folders.entries.length === 0 : pageFiles.length === 0}
          onclick={selectPage}
        />
        <Button
          label="Clear selection"
          disabled={selectionCount() === 0}
          onclick={clearSelection}
        />
        <Button
          accent
          label={selectionCount() > 0 ? 'View selection' : 'View page'}
          disabled={selectionCount() === 0 && pageFiles.length === 0}
          onclick={() => void view()}
        />
      </GridControls>
    </div>
    {#if folderMode}
      <PathBar
        rootLabel={library.name}
        path={folders.path}
        libraryId={library.library_id}
        onNavigate={folders.navigate}
      />
      {#if folders.listing.error && folders.listing.results === null}
        <p class="error">{folders.listing.error}</p>
      {:else if folders.listing.results === null}
        <p class="placeholder">Loading folder…</p>
      {:else}
        {#if folders.listing.error}
          <p class="error">{folders.listing.error}</p>
        {/if}
        <FolderView
          entries={folders.entries}
          {tileSize}
          onNavigate={folders.navigate}
          onOpenFile={viewPage}
        />
      {/if}
    {:else if files.error && files.results === null}
      <p class="error">{files.error}</p>
    {:else if files.results === null}
      <p class="placeholder">Loading files…</p>
    {:else}
      {#if files.error}
        <p class="error">{files.error}</p>
      {/if}
      <div class="grid">
        {#each pageFiles as file (file.fileId)}
          <FileTile
            {file}
            size={tileSize}
            selected={isSelected(file.fileId)}
            onclick={(event) => onTileClick(file, event)}
            ondblclick={() => viewPage(file.fileId)}
          />
        {:else}
          <p class="placeholder">No files match.</p>
        {/each}
      </div>
    {/if}
  </section>
</div>

{#if tagGraph.error}
  <p class="sticky-error">{tagGraph.error}</p>
{/if}

{#if viewer}
  <SlideshowViewer
    libraryId={library.library_id}
    fileIds={viewer.fileIds}
    filesById={knownFiles}
    startIndex={viewer.startIndex}
    onClose={() => (viewer = null)}
    onTagClick={searchForTag}
  />
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .browse-layout {
    display: flex;
    gap: 0;
    align-items: stretch;
    height: 100%;
    min-height: 0;
  }

  .center {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 0;
    background: $color-shell-bg;

    > .placeholder,
    > .error {
      padding: 16px;
    }
  }

  .omnisearch {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 16px;
    background: $color-sidebar-bg;
  }

  .field {
    display: flex;
    align-items: center;
    gap: 8px;

    .label {
      font-size: 11px;
      color: $color-text-dim;
    }

    select {
      padding: 6px 10px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      background: $color-chip-bg;
      border: 0;
      border-radius: 2px;
    }
  }

  .readout {
    font-size: 12px;
    color: $color-text-dim;

    &.selected {
      color: $color-jobs-accent;
    }
  }

  .center > :global(.path-bar) {
    margin: 8px 16px 0;
  }

  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-content: flex-start;
    flex: 1;
    min-height: 0;
    padding: 16px;
    overflow-y: auto;
  }

  .placeholder {
    margin: 0;
    font-size: 13px;
    color: $color-text-dim;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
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
    border: 0;
    border-radius: 2px;
  }
</style>
