# Browse, folders, viewer, and file page

How the client shows files: the grid and folder views, sets, the full-screen viewer, and the file page. For what a user can do, see the README. For selection and menus, see [Selection](selection.md).

## Files

| Path                                 | Holds                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `pages/BrowsePage.svelte`            | Shows `FileBrowser` for the chosen library.                            |
| `lib/browse/FileBrowser.svelte`      | Tag palette, search box, grid and folder views, selection, and viewer. |
| `lib/browse/BrowseFilesModal.svelte` | `FileBrowser` in a dialog, as a file picker.                           |
| `lib/browse/SetView.svelte`          | The files of one open set.                                             |
| `lib/browse/SelectionView.svelte`    | The selected files and folders.                                        |
| `lib/browse/SetTile.svelte`          | The tile of a set.                                                     |
| `lib/browse/query.ts`                | Edits of the query text.                                               |
| `lib/browse/SlideshowViewer.svelte`  | The viewer. `viewers.ts` and `zoom.ts` support it.                     |
| `lib/fileSearch.svelte.ts`           | Paged search for the grid.                                             |
| `lib/folders/`                       | Folder listing, folder mode, `FolderView`, tiles, path bar.            |
| `lib/files/clusters.ts`              | Groups locations by content hash.                                      |
| `pages/FileDetailPage.svelte`        | The file page.                                                         |

`FileSearchInput`, `GridControls`, `TagPalette`, `FileTile`, and `FileTagList` are in `lib/tag/`; see [Tagging](tagging.md).

## Views

`FolderView` is the one tile view for the grid and the folder view. It draws files, folders, and sets, and handles [selection](selection.md#clicks).

- Grid: `createFileSearch` gets the results. `toGridEntries` (`lib/folders/gridEntries.ts`) makes them folder entries, and `FolderView` gets `tileMode="file"`.
- Folders: `createFolderMode` gets the listing, with `tileMode="location"`.

The Browse page and the [Tag page](tagging.md) both use these parts and both ask the server for sets (`sets: true`).

Both pages show the [chosen library](architecture.md#library-choice).

### Search paging

`createFileSearch` and `createFolderListing` follow one pattern. Call them during component setup.

- A new query or page size (or folder) goes back to page 1.
- A change of `setsStamp()` loads again.
- A reply to an old request is dropped.
- When the results shrink and the page is empty, it goes to the last page that has entries.
- The grid search counts all matches only for a new query, library, or set stamp. Other pages send `count=0` and use the kept total. When a page with a kept total is empty, it searches again with a count.

### Folder mode

`createFolderMode` holds the logic that the Browse and Tag pages share.

- With a `stateKey`, `?path=` in the URL means folder view. `''` is the root. No `?path=` means grid.
- A visit with no `?path=` takes the folder that the page stored under `stateKey`, else the mode in `tagpile.viewMode`.
- Without a `stateKey`, the view and folder stay in the component. It starts in the mode in `tagpile.viewMode`, and it does not read or write `?path=` or `tagpile.viewMode`.
- A change of folder (also by the Back button) calls `clearOwnSelection()`.
- A folder that no longer exists (`404`) goes to its parent with no new history entry.
- `resolveFileIds()` asks the server for the files of a selection with folders, for the viewer. It takes at most 5,000 files and shows a toast when there are more.
- `selection()` gives the selection for a request. A dialog reads it one time, when it opens.

`lib/folders/path.ts` works on API paths: `/` between segments, no `/` at either end, and `''` for the root. `normalizeTypedPath` applies the same rules as `parseApiPath` on the server: it reads `\` as `/`, removes extra `/`, and rejects `.`, `..`, a drive letter, and NUL.

`PathBar` shows the breadcrumbs. A click on it opens a text box that completes folder names. It shows no list until the user types. Escape leaves the box. Enter with no highlighted name goes to the typed path.

`FolderTile` is dim when all files below the folder are missing. `FolderPreview` shows the first 4 preview files, or a random 4 when the folder has more than 4 pinned files (`pickPreviews`). Loaded previews fill the first slots, so a file with no preview leaves no gap.

### Sets

The server collapses sets into set entries (see [api.md](../server/api.md)). The client rules:

- A set shows as one `SetTile`: the cover file with a set icon and the number of matching files. It never unfolds in place.
- A click selects its files. A double-click calls `onOpenSet`, and the page shows `SetView` in place of the grid. `SetView` shows all files of the set (`GET /sets/:setId`) as plain tiles, with a Back button.
- The context menu finds a set from `data-set-id` (the tile, or the open view, which also has `data-set-open`).
- After a set write, call `notifySetsChanged()` (`lib/setsStamp.svelte.ts`). Searches, listings, `SetView`, and the file page load again, also in [other windows](selection.md#window-sync).

### Selection view

The count button in `GridControls` shows `SelectionView` in place of the grid. It shows the folders and at most 500 files. Tile places stay when a click changes the selection order. A plain click keeps the other selected entries (`keepSelection`); Ctrl-click removes one.

### Query shortcuts

The tag palette and the sort list edit the text in the search box, so the box always shows the full query. `lib/browse/query.ts` does the edits. The server alone parses the [query language](../search.md).

- The functions change only top-level terms: words that are not in quotes or parentheses.
- `toggleTag` adds a tag, or `not tag` with Shift. A second click with the same mark removes it; the other mark replaces it.
- A new term goes after the old ones. When the old query has a top-level `or`, it goes in parentheses first, because `a or b c` means `a or (b and c)`. A query that ends in a keyword takes the new term as its completion. Commands stay at the end.
- A removed term takes its `not` and any connective that has no term left.
- `quoteTagName` quotes a name that the server would read as something else. Keep it in step with `quoteWord` in `server/src/db/search_operations.ts`.

In the folder view, the sort also orders the folders, so `sortOptions` labels them differently there.

### Browse state

- `FileBrowser` stores the query, folder, page, tile size, page size, and view mode only when it has a `stateKey`. Without one, it still reads the stored tile size, page size, and view mode.
- Tile size is `large` and page size is 24 until the user changes them. The query has a 300 ms debounce. A shortcut searches at once.
- A library change clears the tag store, the results, the known files, the open set, and the selection view.
- The tag counts in the palette cover the selection, else the folder on show, else the search results.
- In folder view, `FileBrowser` gives a folder context to the [context menu](selection.md#page-registration).
- Ctrl+A selects the page. Escape closes the selection view, else clears the selection, else calls `onEscape`. Keys in a form field do nothing.

### File picker

`BrowseFilesModal` gives `FileBrowser` its own empty selection (`beginLocalSelection`). The shared selection comes back when the dialog closes. It has no `stateKey`, so it changes no stored view of the page behind it and no part of the URL. When `onAdd` throws, the dialog stays open and shows the error.

## Viewer

`SlideshowViewer` shows a list of file ids, full window. It reads `GET /api/files/:id/content` and `GET /api/locations/:locationId/content`.

- `viewerKind` (`viewers.ts`) chooses image, video, audio, or none. Its extension lists must agree with `WEB_READY_MIME` in `server/src/routes/files.ts`. Every file of type `image` is an image, because the server converts other images to PNG.
- To add a file type, add a kind in `viewers.ts`, a branch in the viewer, and, if necessary, the type in `WEB_READY_MIME`.
- A content load that fails shows as "none" for that file.
- The file list can change while the viewer is open, so the viewer keeps the index in range.
- For a file with more than one content hash, the viewer loads its locations and shows one thumbnail for each version. A cluster shows its first present location. A version choice applies to that file only. From the folder view, the viewer opens on the clicked location.
- Zoom is for images, from 1 to 8 in steps of 1.25. `zoom.ts` keeps the point under the cursor in place and keeps the image over the stage.
- The slideshow goes on after the chosen time. A video or audio file goes on when it ends. The viewer loads the next image early.
- The information panel loads data only while it is open. A click on a tag there searches for it, or shows plain chips when there is no `onTagClick`.
- The viewer takes the keyboard focus, and leaves full screen when it closes. The keys are in the README.

## File page

`FileDetailPage` shows the content, locations, metadata, sets, and tags of one file. It shows only database data. When EXIF or media data goes into the database, add it to `GET /files/:fileId` and to this page.

- Locations show in clusters by content hash (`clusterLocations`): the cover first, then by first path.
- **Make cover** and **Detach** need `can_tag_files`.
- The user can remove the file from a set or delete the set.
- A change of `relationshipStamp()` loads the file again, without the loading state.
- A location path opens its folder on the Browse page.
- The page reads the file from the active library. On `404` it tries the other libraries of the user, and makes the one that has the file active.
- A click on a tag makes the library of the file the [chosen library](architecture.md#library-choice).

## Tests

- `lib/browse/query.test.ts`, `zoom.test.ts`, `SlideshowViewer.test.ts`.
- `lib/folders/*.test.ts`, `lib/files/clusters.test.ts`.
- `e2e/tests/folder-view.spec.ts`.
