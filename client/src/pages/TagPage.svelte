<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import {
    batchUpdateFiles,
    batchUpdateSelection,
    type BatchOp,
    type ClientSelection,
    resolveSelection,
    clearFolderPreviews,
    fetchFolderInfo,
    type FolderInfo,
    createTag,
    fetchLibraries,
    queryFiles,
    type FileSummary,
    type LibrarySummary,
    type QueriedFile,
    type TagGraphNode,
  } from '../lib/api';
  import {
    connectSelection,
    countOutside,
    mostRecentEntry,
    selectedDirectories,
    selectionCount,
    selectionIds,
  } from '../lib/selection.svelte';
  import { showToast } from '../lib/toast.svelte';
  import { createFileSearch } from '../lib/fileSearch.svelte';
  import { loadPageState, savePageState } from '../lib/pageState';
  import { recall, remember } from '../lib/sessionState';
  import ConfirmationModal from '../lib/ConfirmationModal.svelte';
  import { createFolderMode } from '../lib/folders/folderMode.svelte';
  import FolderView from '../lib/folders/FolderView.svelte';
  import SelectionView from '../lib/browse/SelectionView.svelte';
  import SetView from '../lib/browse/SetView.svelte';
  import { loadSelectedFiles } from '../lib/selectedFiles.svelte';
  import { toGridEntries } from '../lib/folders/gridEntries';
  import PathBar from '../lib/folders/PathBar.svelte';
  import { clearTagStore, tagStore } from '../lib/tagStore.svelte';
  import {
    announceRelationshipChange,
    clearFolderContext,
    relationshipStamp,
    setActiveLibraryId,
    setFolderContext,
    setSetOpener,
  } from '../lib/contextmenu/contextmenu.svelte';
  import Button from '../lib/Button.svelte';
  import FileSearchInput from '../lib/tag/FileSearchInput.svelte';
  import GridControls, { type TileSize } from '../lib/tag/GridControls.svelte';
  import { setSort, sortOf } from '../lib/browse/query';
  import QuickApplyBar from '../lib/tag/QuickApplyBar.svelte';
  import QuickTagModal from '../lib/tag/QuickTagModal.svelte';
  import SelectionInspector from '../lib/tag/SelectionInspector.svelte';
  import TagPalette from '../lib/tag/TagPalette.svelte';
  import { viewCountScope } from '../lib/tagGraph/browse';
  import { buildIndex } from '../lib/tagGraph/model';
  import { createTagCounts, createTagGraphLoader } from '../lib/tagGraph/tagBrowserData.svelte';

  let { debounceMs = 300 }: { debounceMs?: number } = $props();

  const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

  // ---- Library context: the tag workspace operates on the caller's first library ----

  let libraries = $state<LibrarySummary[] | null>(null);
  let librariesError = $state<string | null>(null);
  const library = $derived(libraries?.[0] ?? null);

  $effect(() => {
    fetchLibraries()
      .then((libs) => (libraries = libs))
      .catch((e) => (librariesError = errorMessage(e)));
  });

  $effect(() => {
    setActiveLibraryId(library?.library_id ?? null);
  });

  $effect(() => {
    if (library) connectSelection(library.library_id);
  });

  let previousLibraryId: number | null = null;

  $effect(() => {
    if (!library) return;
    // Tag and file ids are global rowids, so cached state must not leak across libraries.
    if (previousLibraryId !== null && previousLibraryId !== library.library_id) {
      clearTagStore();
    }
    previousLibraryId = library.library_id;
    files.reset();
    folders.reset();
    knownFiles.clear();
    openedSet = null;
    selectionOpen = false;
  });

  // ---- Tag vocabulary: the tag browser in the left panel + a tag info map for display ----

  /** Every tag seen so far, keyed by id; the inspector uses it for names and colors. */
  const tagInfo = tagStore();
  const tagGraph = createTagGraphLoader({ libraryId: () => library?.library_id ?? null });
  const tagIndex = $derived(buildIndex(tagGraph.graph));

  /** Loads the tag graph and the counts again after a change to the tags of files, here and
   *  in the other windows. */
  function refreshTags() {
    announceRelationshipChange();
    tagGraph.refresh();
    tagCounts.refresh();
  }

  // ---- File search: the omnisearch box drives the center grid ----

  /** Entries per grid page, chosen from the dropdown under the search bar. */
  let pageSize = $state(recall('tag-page-size', 24));

  /** Grid tile size, chosen from the dropdown under the search bar. */
  let tileSize = $state<TileSize>(recall<TileSize>('tag-tile-size', 'medium'));
  $effect(() => {
    remember('tag-page-size', pageSize);
    remember('tag-tile-size', tileSize);
  });

  /** The page keeps its query and folder in `localStorage` for the next visit. */
  const STATE_KEY = 'tag';
  const savedQuery = loadPageState(STATE_KEY).query;
  let searchDraft = $state(savedQuery);
  let searchQuery = $state(savedQuery.trim());

  $effect(() => {
    savePageState(STATE_KEY, { query: searchQuery });
  });
  /** Every file summary seen so far, keyed by id; the deck shows selected files with it. */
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

  const files = createFileSearch({
    libraryId: () => library?.library_id ?? null,
    query: () => searchQuery,
    pageSize: () => pageSize,
    sets: true,
    enabled: () => folders.mode === 'grid',
    stateKey: STATE_KEY,
    onFiles: (loaded) => {
      for (const file of loaded) knownFiles.set(file.fileId, file);
    },
  });

  const folders = createFolderMode({
    libraryId: () => library?.library_id ?? null,
    query: () => searchQuery,
    pageSize: () => pageSize,
    sets: true,
    stateKey: STATE_KEY,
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
    libraryId: () => library?.library_id ?? null,
    scope: () => countView.scope,
  });

  loadSelectedFiles(() => library?.library_id ?? null, knownFiles);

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

  // The context menu reads the folder view through this module state.
  $effect(() => {
    const lib = library;
    if (!folderMode || !lib) return;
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

  // ---- Selection detail: the inspector describes the most recently selected file ----

  let detail = $state<QueriedFile | null>(null);
  let detailError = $state<string | null>(null);
  let detailStamp = $state(0);

  $effect(() => {
    const lib = library;
    const recent = mostRecentEntry();
    const id = recent?.kind === 'file' ? recent.fileId : null;
    const stamp = detailStamp + relationshipStamp();
    if (!lib || id === null) {
      detail = null;
      detailError = null;
      return;
    }
    let cancelled = false;
    queryFiles(lib.library_id, [id], ['instances', 'locations'])
      .then((res) => {
        if (cancelled || stamp !== detailStamp + relationshipStamp()) return;
        detail = res.files.find((f) => f.fileId === id) ?? null;
        detailError = null;
      })
      .catch((e) => {
        if (!cancelled && stamp === detailStamp + relationshipStamp())
          detailError = errorMessage(e);
      });
    return () => {
      cancelled = true;
    };
  });

  // ---- Folder detail: the inspector describes a folder when it is the most recent entry ----

  let folderInfo = $state<FolderInfo | null>(null);

  $effect(() => {
    const lib = library;
    const recent = mostRecentEntry();
    const query = folderMode ? searchQuery : '';
    // Read the stamps so a tag change or a pin reset loads the info again.
    const stamp = detailStamp + relationshipStamp();
    if (!lib || recent?.kind !== 'directory') {
      folderInfo = null;
      return;
    }
    let cancelled = false;
    fetchFolderInfo(lib.library_id, recent.path, query)
      .then((info) => {
        if (!cancelled && stamp === detailStamp + relationshipStamp()) {
          folderInfo = info;
          detailError = null;
        }
      })
      .catch((e) => {
        if (!cancelled) detailError = errorMessage(e);
      });
    return () => {
      cancelled = true;
    };
  });

  async function resetFolderPreview(): Promise<void> {
    const lib = library;
    const info = folderInfo;
    if (!lib || !info) return;
    try {
      await clearFolderPreviews(lib.library_id, info.path);
      folders.refresh();
      detailStamp++;
    } catch (e) {
      actionError = errorMessage(e);
    }
  }

  // ---- Actions ----

  let actionError = $state<string | null>(null);
  let applying = $state(false);
  let quickTagOpen = $state(false);
  /** The selection from when Quick apply opened, or null when it is closed. Another window
   *  can change the shared selection while the box is open. */
  let quickApplySelection = $state.raw<ClientSelection | null>(null);

  /** A tag click with folders selected waits here for the user to confirm. */
  let pendingTag = $state.raw<{
    tag: TagGraphNode;
    selection: ClientSelection;
    files: number;
    folders: number;
  } | null>(null);

  async function onTagClick(tag: TagGraphNode) {
    const lib = library;
    const ids = selectionIds();
    if (!lib || applying) return;
    if (selectedDirectories().length > 0) {
      applying = true;
      actionError = null;
      try {
        const selection = folders.selection();
        const { total } = await resolveSelection(lib.library_id, selection, 0);
        pendingTag = {
          tag,
          selection,
          files: total,
          folders: selection.directories?.length ?? 0,
        };
      } catch (e) {
        actionError = errorMessage(e);
      } finally {
        applying = false;
      }
      return;
    }
    if (ids.length === 0) return;
    applying = true;
    actionError = null;
    try {
      await batchUpdateFiles(lib.library_id, ids, [{ op: 'tag', tagId: tag.tagId }]);
      detailStamp++;
      refreshTags();
    } catch (e) {
      actionError = errorMessage(e);
    } finally {
      applying = false;
    }
  }

  async function confirmTag(): Promise<void> {
    const pending = pendingTag;
    if (!pending || !library) return;
    await batchUpdateSelection(library.library_id, pending.selection, [
      { op: 'tag', tagId: pending.tag.tagId },
    ]);
    pendingTag = null;
    detailStamp++;
    refreshTags();
  }

  async function onCreateTag(alias: string, color: string | null): Promise<void> {
    const lib = library;
    if (!lib) throw new Error('No library selected');
    await createTag(lib.library_id, { alias, color });
    quickTagOpen = false;
    refreshTags();
  }

  /** What Quick apply applies to, such as "3 files and 1 folder". */
  const quickApplyTarget = $derived.by(() => {
    const parts: string[] = [];
    const fileCount = quickApplySelection?.fileIds?.length ?? 0;
    const folderCount = quickApplySelection?.directories?.length ?? 0;
    if (fileCount > 0) parts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
    if (folderCount > 0) parts.push(`${folderCount} ${folderCount === 1 ? 'folder' : 'folders'}`);
    return parts.join(' and ');
  });

  /** Sends the Quick apply ops to every file of the selection, folders included. */
  async function quickApply(ops: BatchOp[]): Promise<void> {
    const lib = library;
    const selection = quickApplySelection;
    if (!lib || !selection) throw new Error('No library selected');
    const { fileCount } = await batchUpdateSelection(lib.library_id, selection, ops);
    quickApplySelection = null;
    showToast(`Applied to ${fileCount} ${fileCount === 1 ? 'file' : 'files'}.`, 'success');
    detailStamp++;
    refreshTags();
  }

  function openQuickApply() {
    if (!library?.permissions.canTagFiles) return;
    if (selectionCount() === 0) {
      showToast('Select files or folders first, then press ` to apply tags.');
      return;
    }
    quickApplySelection = folders.selection();
  }

  function onKeydown(event: KeyboardEvent) {
    if (!library) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    const modalOpen = quickApplySelection !== null || quickTagOpen || pendingTag !== null;
    if (event.key === '`' && !event.ctrlKey && !event.metaKey && !event.altKey && !modalOpen) {
      event.preventDefault();
      openQuickApply();
      return;
    }
    if (!folderMode) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      folders.selectPage();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="tag-layout">
  {#if librariesError}
    <p class="error">{librariesError}</p>
  {:else if libraries === null}
    <p class="placeholder">Loading library…</p>
  {:else if library === null}
    <p class="placeholder">Create a library first to tag its files.</p>
  {:else}
    <TagPalette
      index={tagIndex}
      loading={tagGraph.graph === null}
      counts={tagCounts.counts}
      countsLabel={countView.label}
      {debounceMs}
      openCategoryOnClick
      hint="Click a tag to add it to the selected files. Press ` to type tags and values."
      canCreate={library.permissions.canCreateTag}
      onTagClick={(tag) => void onTagClick(tag)}
      onQuickTag={() => (quickTagOpen = true)}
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
          sort={sortOf(searchDraft)}
          onSort={(next) => {
            searchDraft = setSort(searchDraft, next);
            searchQuery = searchDraft.trim();
          }}
        >
          {#if folderMode}
            {#if folders.listing.results !== null}
              <span class="readout">
                {folders.listing.results.total}
                {folders.listing.results.total === 1 ? 'entry' : 'entries'}
              </span>
            {/if}
            <Button
              label="Select page"
              disabled={folders.entries.length === 0}
              onclick={folders.selectPage}
            />
          {/if}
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
          onOpenSet={openSetView}
        />
      {/if}
    </section>

    <SelectionInspector
      detail={folderInfo ? null : detail}
      folder={folderInfo}
      directories={selectedDirectories()}
      canTag={library.permissions.canTagFiles}
      onResetPreview={() => void resetFolderPreview()}
      selection={selectionIds()}
      filesById={knownFiles}
      {tagInfo}
      {tagIndex}
    />
  {/if}
</div>

{#if (tagGraph.error || actionError || detailError) && library}
  <p class="sticky-error">{tagGraph.error ?? actionError ?? detailError}</p>
{/if}

{#if pendingTag}
  <ConfirmationModal
    title="Tag files"
    message={`Tag ${pendingTag.files} ${pendingTag.files === 1 ? 'file' : 'files'} in ${pendingTag.folders} ${pendingTag.folders === 1 ? 'folder' : 'folders'} with ${pendingTag.tag.name}?`}
    confirmLabel="Tag files"
    onConfirm={confirmTag}
    onCancel={() => (pendingTag = null)}
  />
{/if}

{#if quickApplySelection && library}
  <QuickApplyBar
    libraryId={library.library_id}
    canCreate={library.permissions.canCreateTag}
    targetLabel={quickApplyTarget}
    onApply={quickApply}
    onClose={() => (quickApplySelection = null)}
  />
{/if}

{#if quickTagOpen}
  <QuickTagModal onCreate={onCreateTag} onCancel={() => (quickTagOpen = false)} />
{/if}

<style lang="scss">
  @use '../styles/variables' as *;

  .tag-layout {
    display: flex;
    gap: 0;
    align-items: stretch;
    height: 100vh;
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

  .center > :global(.path-bar) {
    margin: 8px 16px 0;
  }

  .readout {
    font-size: 12px;
    color: $color-text-dim;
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
