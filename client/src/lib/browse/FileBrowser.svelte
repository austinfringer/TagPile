<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import Button from '../Button.svelte';
  import { type FileSummary, type LibrarySummary, type TagGraphNode } from '../api';
  import { quoteTagName, setSort, sortOf, termMarks, toggleTag } from './query';
  import { createFolderMode } from '../folders/folderMode.svelte';
  import FolderView from '../folders/FolderView.svelte';
  import { toGridEntries } from '../folders/gridEntries';
  import PathBar from '../folders/PathBar.svelte';
  import SelectionView from './SelectionView.svelte';
  import SetView from './SetView.svelte';
  import SlideshowViewer from './SlideshowViewer.svelte';
  import {
    clearFolderContext,
    setFolderContext,
    setSetOpener,
  } from '../contextmenu/contextmenu.svelte';
  import { createFileSearch } from '../fileSearch.svelte';
  import { loadSelectedFiles } from '../selectedFiles.svelte';
  import { loadPageState, savePageState } from '../pageState';
  import {
    addToSelection,
    clearSelection,
    countOutside,
    selectedDirectories,
    selectionCount,
    selectionIds,
  } from '../selection.svelte';
  import FileSearchInput from '../tag/FileSearchInput.svelte';
  import GridControls, { PAGE_SIZES, TILE_SIZES, type TileSize } from '../tag/GridControls.svelte';
  import TagPalette from '../tag/TagPalette.svelte';
  import { clearTagStore } from '../tagStore.svelte';
  import { viewCountScope } from '../tagGraph/browse';
  import { buildIndex } from '../tagGraph/model';
  import { createTagCounts, createTagGraphLoader } from '../tagGraph/tagBrowserData.svelte';

  /** The Browse page body: the tag browser, the search box, the grid and folder views, the
   *  selection, and the viewer. The Browse page and `BrowseFilesModal` both show it.
   *  The selection is the one in `lib/selection.svelte.ts`. */
  let {
    library,
    debounceMs = 300,
    query = $bindable(''),
    onEscape,
    stateKey,
  }: {
    library: LibrarySummary;
    debounceMs?: number;
    /** The search query in use (debounced). A folder selection uses it as a filter. */
    query?: string;
    /** Called on Escape when the selection is empty. */
    onEscape?: () => void;
    /** Keeps the query and the folder under this page key (`lib/pageState.ts`), so they
     *  come back on the next visit. Omit it in a dialog. */
    stateKey?: string;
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
    openedSet = null;
    selectionOpen = false;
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

  // svelte-ignore state_referenced_locally
  const savedQuery = stateKey ? loadPageState(stateKey).query : '';
  let searchDraft = $state(savedQuery);
  let searchQuery = $state(savedQuery.trim());
  /** Every file summary seen so far, keyed by id; the viewer shows selected files with it. */
  const knownFiles = new SvelteMap<number, FileSummary>();
  /** The id of the set that the user opened with a double-click, or null. */
  let openedSet = $state<number | null>(null);
  /** The files of the open set, or null until they load. */
  let setFileIds = $state<number[] | null>(null);
  /** The page shows the selection in place of the grid. */
  let selectionOpen = $state(false);

  function openSetView(setId: number) {
    setFileIds = null;
    selectionOpen = false;
    openedSet = setId;
  }

  $effect(() => {
    const q = searchDraft.trim();
    const timer = setTimeout(() => (searchQuery = q), debounceMs);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    query = searchQuery;
  });

  $effect(() => {
    if (stateKey) savePageState(stateKey, { query: searchQuery });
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
    sets: true,
    enabled: () => folders.mode === 'grid',
    // svelte-ignore state_referenced_locally
    stateKey,
    onFiles: (loaded) => {
      for (const file of loaded) knownFiles.set(file.fileId, file);
    },
  });

  const folders = createFolderMode({
    libraryId: () => library.library_id,
    query: () => searchQuery,
    pageSize: () => pageSize,
    sets: true,
    // svelte-ignore state_referenced_locally
    stateKey,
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
  loadSelectedFiles(() => library.library_id, knownFiles);

  /** The selected entries that the page does not show. Zero while a view loads. */
  const outOfView = $derived.by(() => {
    if (selectionOpen) return 0;
    if (openedSet !== null) return setFileIds === null ? 0 : countOutside(setFileIds);
    if (folderMode) {
      if (folders.listing.results === null) return 0;
      return countOutside(
        folders.pageFiles.map((f) => f.fileId),
        folders.entries.flatMap((e) => (e.kind === 'directory' ? [e.path] : [])),
      );
    }
    return files.results === null ? 0 : countOutside(files.results.files.map((f) => f.fileId));
  });

  $effect(() => setSetOpener(openSetView));

  /** The files of the page, each one time, in the order of the tiles. */
  const pageFiles = $derived(
    (folderMode ? folders.pageFiles : (files.results?.files ?? [])).filter(
      (file, i, all) => all.findIndex((f) => f.fileId === file.fileId) === i,
    ),
  );

  const marks = $derived(termMarks(searchDraft));
  const markOf = (tag: TagGraphNode) => marks.get(quoteTagName(tag.name));

  const sort = $derived(sortOf(searchDraft));

  // ---- Selection and the viewer ----

  /** The files that the full-screen viewer shows, or null when it is closed. */
  let viewer = $state<{ fileIds: number[]; startIndex: number; locationId?: number } | null>(null);

  function selectPage() {
    if (folderMode) folders.selectPage();
    else addToSelection(pageFiles.map((f) => f.fileId));
  }

  /** Opens the viewer on the files of the current page. */
  function viewPage(fileId?: number, locationId?: number) {
    const fileIds = pageFiles.map((f) => f.fileId).filter((id, i, all) => all.indexOf(id) === i);
    if (fileIds.length === 0) return;
    viewer = {
      fileIds,
      startIndex: Math.max(0, fileId === undefined ? 0 : fileIds.indexOf(fileId)),
      locationId,
    };
  }

  /** Opens the viewer on the selection, or on the page when no file is selected. */
  async function view() {
    if (selectedDirectories().length > 0) {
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
      if (selectionOpen) selectionOpen = false;
      else if (selectionCount() > 0) clearSelection();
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
        bind:selectionOpen
        {outOfView}
        page={folderMode ? folders.listing.page : files.page}
        pageCount={folderMode
          ? folders.listing.results === null
            ? null
            : folders.listing.pageCount
          : files.results === null
            ? null
            : files.pageCount}
        onPage={folderMode ? folders.listing.goToPage : files.goToPage}
        {sort}
        onSort={(next) => setQuery(setSort(searchDraft, next))}
      >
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
    {#if selectionOpen}
      <SelectionView
        libraryId={library.library_id}
        filesById={knownFiles}
        {tileSize}
        onClose={() => (selectionOpen = false)}
        onNavigate={(path) => {
          selectionOpen = false;
          folders.navigate(path);
        }}
        onOpenFile={(fileIds, fileId, locationId) =>
          (viewer = { fileIds, startIndex: Math.max(0, fileIds.indexOf(fileId)), locationId })}
      />
    {:else if openedSet !== null}
      <SetView
        libraryId={library.library_id}
        setId={openedSet}
        {tileSize}
        onClose={() => (openedSet = null)}
        onFiles={(loaded) => {
          setFileIds = loaded.map((f) => f.fileId);
          for (const file of loaded) knownFiles.set(file.fileId, file);
        }}
        onOpenFile={(fileIds, fileId, locationId) =>
          (viewer = { fileIds, startIndex: Math.max(0, fileIds.indexOf(fileId)), locationId })}
      />
    {:else if folderMode}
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
          onOpenSet={openSetView}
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
      <FolderView
        entries={toGridEntries(files.results.entries)}
        {tileSize}
        tileMode="file"
        onNavigate={folders.navigate}
        onOpenFile={(fileId) => viewPage(fileId)}
        onOpenSet={openSetView}
      />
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
    startLocationId={viewer.locationId}
    onClose={() => (viewer = null)}
    onTagClick={searchForTag}
    {tagIndex}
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

  .readout {
    font-size: 12px;
    color: $color-text-dim;
  }

  .center > :global(.path-bar) {
    margin: 8px 16px 0;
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
