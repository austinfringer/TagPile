# Selection, window sync, and context menu

## Files

| Path                                    | Holds                                             |
| --------------------------------------- | ------------------------------------------------- |
| `lib/selection.svelte.ts`               | The selection and its sync.                       |
| `lib/selectedFiles.svelte.ts`           | Loads summaries for selected files.               |
| `lib/windowSync.ts`                     | Messages between windows.                         |
| `lib/setsStamp.svelte.ts`               | "The sets changed" counter.                       |
| `lib/contextmenu/contextmenu.svelte.ts` | Menu state, targets, entries, and change notices. |
| `lib/contextmenu/ContextMenu.svelte`    | Draws the menu and its dialogs.                   |
| `lib/automations.svelte.ts`             | The automations that the menu offers.             |

## Selection

The selection is an ordered list of file ids and an ordered list of folder paths (API form). The last entry is the most recent.

- Change it only through the functions of `selection.svelte.ts`.
- `selectionIds()` and `mostRecentSelection()` cover files only. Use `selectedDirectories()` and `mostRecentEntry()` for folders.
- `clientSelection(query)` gives the form that the server takes. The query goes in only with folders, because it filters folder contents only.
- A page calls `connectSelection(libraryId)` and does not clear the selection when it loads. A different library starts empty.
- A folder change calls `clearOwnSelection()`, which keeps a selection that another window made.
- Another window can change the selection at any time. A dialog or menu reads it one time, when it opens, and sends that value.
- The selection can hold files that the page did not load. `loadSelectedFiles` (call it during component setup) gets them, 500 at a time, and removes files that no longer exist.

### Clicks

`FolderView` handles clicks on tiles.

- A click selects that entry only. A click on a selected entry clears the whole selection.
- Ctrl-click adds or removes one entry.
- Shift-click adds the range from the most recent entry to the clicked one. The clicked entry ends as the most recent. Set tiles are not part of a range.
- A click on a set tile selects its files (`selectMany`). Ctrl keeps the other entries.
- With `keepSelection`, a plain click keeps the other entries and makes the entry the most recent.
- A double-click must not change the selection. The first click records it (`captureSelection`), the second click does nothing, and the double-click puts it back before it opens a folder or set.

### Local selection

`beginLocalSelection()` gives a dialog its own empty selection, which other windows do not see. While it is active, the module keeps the shared selection aside and still takes updates into it. The returned function puts it back.

## Window sync

All windows of one browser profile that show the same library share one selection. `windowSync.ts` uses a `BroadcastChannel`; the server has no part. `startWindowSync()` runs in `main.ts`. Before that (in tests), or with no `BroadcastChannel`, nothing is sent. The sender does not get its own message.

| Message             | Meaning                                        |
| ------------------- | ---------------------------------------------- |
| `selection`         | The full selection of a library, with a clock. |
| `selection-request` | A window that connects asks for the selection. |
| `sets`              | The sets changed.                              |
| `relationships`     | A relationship, value, or exemplar changed.    |

- Each change raises the clock and sends the full selection. The highest clock wins; the window id breaks a tie.
- A window that gets an older clock sends its own selection back, because the sender missed a change.
- The window id comes from `Math.random`, not `crypto.randomUUID`, which does not exist on a page served over plain HTTP.

### Change notices

- `notifyRelationshipChanged()`: call it after a relationship, value, or exemplar write. It raises `relationshipStamp()` here and in other windows. Tag lists load again on the stamp.
- `announceRelationshipChange()`: tells only the other windows. Use it when the page loads its own data again.
- `notifySetsChanged()`: call it after a set write. It raises `setsStamp()` here and in other windows.

## Context menu

`ContextMenu.svelte` is mounted one time in `App.svelte` and takes every right click. Ctrl+right-click opens the menu of the browser.

### Page registration

- Every library page calls `setActiveLibraryId`. It clears the tag store on a library change and loads the automations. A page that does not call it makes the menu use the first library.
- A page with a folder view calls `setFolderContext` (library, path, query, permission, navigate, refresh) and `clearFolderContext` on exit.
- A page that can open a set calls `setSetOpener`. It returns the function that removes the opener.

### Menu targets

The target is the nearest element with `data-context`.

| `data-context` | Other attributes                                                                         |
| -------------- | ---------------------------------------------------------------------------------------- |
| `tag`          | `data-tag-id`, `data-tag-name`; `data-attached-file` and `data-exemplar` for a file tag. |
| `file`         | `data-file-id`, `data-file-name`                                                         |
| `directory`    | `data-directory-path`, `data-directory-name`                                             |

A set is separate from the target: the nearest `data-set-id`, with `data-set-open` on an open set view.

### Entries

`entriesFor` builds the list. Copy, Paste, and Select All are always at the end.

| Target or state    | Entries                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| Tag on a file      | Add Value, Edit Relationship, Delete Relationship, exemplar actions, Edit Tag, View Tag.                 |
| Other tag          | Edit Tag, View Tag.                                                                                      |
| File               | View File, Exemplar of…, and Set to folder preview (in a folder view, with `can_tag_files`).             |
| Folder             | Open folder.                                                                                             |
| Browse or Tag page | Merge (2 or more files), the Set submenu (1 or more), set actions on a set, and the Automations submenu. |

- When **Delete Relationship** or **Remove exemplar** fails, a toast shows the error.
- **Set to folder preview** takes the selected files, or the clicked file when no file is selected.
- **Merge** keeps the largest file and then clears the selection.
- On a set tile, the set actions use the selection only, because the file of the tile is just the cover. In an open set they can also use the clicked file.
- The menu opens at once. It then loads the sets of the selected files (2 to 100 files) and adds the **Add to set** rows. A submenu has one level, so each set has its own row. **Merge sets** moves all files into the largest set and deletes the others.
- **Automations** shows only on the Browse and Tag pages. With nothing selected in a folder view, it runs on the current folder. It removes `query` for an automation that does not accept one. An automation is off when it does not accept files or folders that are selected.

Add Value, Edit Relationship, Edit Tag, and the exemplar actions open a dialog through `stubModal()`, after the menu closes. The dialogs are in `lib/tag/` (see [Tagging](tagging.md)).

### Position

The menu moves back inside the window when it passes an edge. A submenu moves to the left only when it fits better there, and moves up to stay inside. The menu closes on scroll, resize, window blur, an outside click, and Escape.

## Tests

`lib/selection.svelte.test.ts`, `lib/windowSync.test.ts`, `lib/contextmenu/*.test.ts`, `lib/folders/FolderView.test.ts`, `lib/automations.svelte.test.ts`, and `e2e/tests/window-sync.spec.ts`.
