# Tagging UI

The Tag page and the components that put tags on files. For the tag model, see [tags.md](../server/tags.md). To manage the tags themselves, see [tag-management.md](tag-management.md).

## Files

Paths are under `client/src/`.

| File                                                           | Holds                                                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pages/TagPage.svelte`                                         | The page: tag palette, search box, grid or folders, inspector.                          |
| `lib/tag/TagPalette.svelte`                                    | The left panel: `TagBrowser` and the **Quick tag** button. The Browse page uses it too. |
| `lib/tag/QuickApplyBar.svelte`, `quickApply.ts`                | The box that applies typed tags and values. The `.ts` file holds the pure parser.       |
| `lib/tag/QuickTagModal.svelte`                                 | Creates one tag with a name and a color.                                                |
| `lib/tag/SelectionInspector.svelte`                            | The right panel: the most recent file or folder of the selection.                       |
| `lib/tag/StackViewerModal.svelte`                              | Full-screen view of the selected files.                                                 |
| `lib/tag/FileTagList.svelte`, `fileTags.ts`                    | The tags of one file, in groups by category.                                            |
| `lib/tag/FileSearchInput.svelte`                               | The search box with query completion (Browse and Tag pages).                            |
| `lib/tag/GridControls.svelte`                                  | Sort, tile size, page size, paging, grid or folder mode, selection count.               |
| `lib/tag/FileTile.svelte`                                      | One file tile.                                                                          |
| `lib/tag/TagAutocompleteInput.svelte`                          | Picks one tag, or creates it.                                                           |
| `lib/tag/AddValueModal.svelte`, `EditRelationshipModal.svelte` | Add and edit the values of a tag on a file. The context menu opens them.                |
| `lib/tagStore.svelte.ts`                                       | Cache of tag summaries for names and colors.                                            |
| `lib/tagColors.ts`                                             | Chip colors.                                                                            |

## Concepts

### The Tag page

The page works on the first library of the user. It uses the same file search, folder mode, set view, selection view, and grid as the Browse page (see [browse.md](browse.md) and [selection.md](selection.md)). It keeps the query and folder in `localStorage` under the state key `tag`, and the tile and page size in memory.

A click on a tag in the palette applies the tag to the selection:

- With files only, the page sends one `tag` op for the selected ids.
- With a folder in the selection, the page first counts the files (`resolveSelection` with limit 0). A dialog asks the user to confirm. The confirmed write sends the selection that the count used.

The counts in the tag list cover, in this order: the selection, else the folder on show, else the search results (`viewCountScope` in `lib/tagGraph/browse.ts`). The search query filters the selected folders only in folder mode. In grid mode it is the search of the grid, not a folder filter.

### Quick apply

The backtick key opens the bar. The bar reads the selection once, when it opens, because another window can change the shared selection.

The box holds terms between spaces:

| Term                           | Effect                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `cat`                          | Applies `cat`.                                                                     |
| `rating:5`                     | Applies `rating` and adds the number 5.                                            |
| `note:abc`, `note:"two words"` | Adds a text value. A quoted value is always text, so `page:"4"` adds the text `4`. |
| `cat:#orange`                  | Adds a tag value that points at `orange`.                                          |
| `"light blue":2`               | A tag name with a space, `:`, or `"` goes in quotes.                               |

Apply order:

1. `parseQuickApply` reads the whole box and reports the first bad term. A number that is too large to store is a bad term.
2. `resolveTagIds` finds each name, one at a time. Names match without case. A missing name gets a temporary id, and only when the user can create tags.
3. `buildOps` makes the batch ops. A tag with a value gets no separate `tag` op, because `addValue` applies the tag. A repeated op goes in one time.
4. The bar rejects more than 50 ops (`MAX_OPS`, the same as `MAX_BATCH_OPS` on the server).
5. The bar creates the missing tags, one time each, and builds the ops again with their ids. It creates no tag before the checks above pass, so a rejected apply leaves no new tags.

Enter applies the box. Tab picks a suggestion. In a value position, the number and text rows go above the tag rows, because they are more common. A suggested text value that reads as a number or a tag value goes in quotes.

### File tag list

`FileTagList` shows what tags one file has. The Tag page inspector, the file page, and the viewer information panel use it. It does not search.

`groupFileTags` puts each tag under its nearest category ancestor along primary parents, also when plain tags are between them. A category tag on the file makes its group (it can be empty) and gets no chip. Groups are in name order, with the uncategorized group last. Tags with values show as full rows, the others as chips. When the tag graph does not have a tag yet, the direct parent gives the group.

The component loads the tag graph only when the caller gives no `index` prop. Give `index={null}` or an index to prevent a second load.

### Search box

`FileSearchInput` completes the query with `/autocomplete`. A completion replaces the `from`..`to` span of the reply. It shows suggestions only for text that the user typed, not for text that the page set (for example, a tag click on the Browse page). A dismissed list stays closed until the text changes.

### Tag picker

`TagAutocompleteInput` shows a **Create** row when no tag has the typed text as an alias (case ignored). An excluded tag still counts, because its alias is taken. The new tag gets the server defaults. Set `allowCreate={false}` to hide the row.

### Selection inspector

The inspector describes the most recent entry of the selection. A folder replaces the file detail. The deck shows the last three selected files and opens `StackViewerModal`. The viewer opens on the most recent file and does not follow later selection changes, except to keep its index in range. It requests full content for images only.

### Tiles

`FileTile` has two variants: `file` (shows `×N` for variants) and `location` (folder view, shows `≈` when the file has near matches). A missing file is dim. A video preview has a `strip` asset: square frames side by side, with the count in `info.frames`. The tile loads it on the first hover.

### Tag cache and colors

`tagStore()` is a reactive map of tag summaries for one library. `lib/api.ts` fills it from replies. A write for another library clears it, and the Tag page clears it on a library change.

`tagColorSpec` uses the HSL lightness of the color. The fill is the color. The border is 20 points away from the middle lightness. The text is white on a dark color, else the same hue and saturation at 12% lightness. A missing or invalid color uses `DEFAULT_TAG_COLOR`.

## Rules

- After a tag or value write, call `notifyRelationshipChanged()`, or `announceRelationshipChange()` when the page reloads its own data (see [selection.md](selection.md)).
- Tag and file ids are not unique in meaning across libraries. Clear cached state on a library change.
- Reuse `TagBrowser`, `FileTagList`, `TagAutocompleteInput`, `TagColorField`, `SuggestionList` with `handleSuggestionKey`, and `TagSuggestionRow`. Do not write new ones.
- A read of a suggestion list is best-effort. On a failure, keep the current list.
- The `onApply` and `onCreate` callbacks of the bar and modals throw on failure. The dialog then stays open and shows the error. The parent closes it on success.

## How to extend

- **A new Quick apply syntax:** change `readTerms`, `parseQuickApply`, `quickContext`, `valueInsert`, and `buildOps` in `quickApply.ts`, then the rows in the bar.
- **A new value kind:** update `AddValueModal`, `EditRelationshipModal`, `fileTags.ts`, and the server (see [tags.md](../server/tags.md)). `AddValueModal` offers text, number, and tag values. No dialog can add or edit an anchor value.

## Tests

Tests are next to the code. `quickApply.test.ts` and `fileTags.test.ts` cover the pure logic. Pages and inputs take `debounceMs` so tests can make it short. For the component test setup, see [architecture.md](architecture.md).
