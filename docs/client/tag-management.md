# Tag management UI

The Manage tags page, the tag page, the tag graph, the wiki editor, and exemplars. For the tag model and the wiki link rules, see [tags.md](../server/tags.md). For how tags go on files, see [tagging.md](tagging.md).

## Files

Paths are under `client/src/`.

| File                                                                              | Holds                                                                       |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `pages/ManageTagsPage.svelte`                                                     | Three columns: tag tree, tag page, inspector with a small graph.            |
| `pages/TagDetailPage.svelte`                                                      | The tag page: tabs **Wiki**, **Aliases**, **Relationships**, **Exemplars**. |
| `lib/tagGraph/TagBrowser.svelte`, `TagTreeView.svelte`                            | Search box, category path box, and the list or tree.                        |
| `lib/tagGraph/TagGraphView.svelte`, `TagGraphModal.svelte`                        | The graph, and the full graph in a modal.                                   |
| `lib/tagGraph/TagManageInspector.svelte`                                          | Parents, children, components, and links of the selected tag.               |
| `lib/tagGraph/model.ts`, `browse.ts`, `layout.ts`                                 | Pure logic: indexes and subgraphs, browser views, graph layout.             |
| `lib/tagGraph/tagBrowserData.svelte.ts`                                           | Loaders for the tag graph and the tag counts.                               |
| `lib/tag/EditTagModal.svelte`                                                     | The tag editor that the context menu and the inspector open.                |
| `lib/tag/WikiEditor.svelte`, `wikiEditor.ts`                                      | The Tiptap editor and its setup.                                            |
| `lib/tag/WikiContent.svelte`, `wiki.ts`                                           | A small markdown renderer and the link rules.                               |
| `lib/tag/ExemplarsSection.svelte`, `ExemplarStrip.svelte`, `ExemplarModal.svelte` | Exemplar galleries, preview row, and dialog.                                |
| `lib/tag/TagColorField.svelte`                                                    | Own color or inherited color.                                               |

## Concepts

### Data

The client loads the whole tag graph (`GET /tag-graph`) and computes everything from it. `buildIndex` makes the maps: parents (primary first), children, components, component owners, plain links and back-links, and roots. The loaders load again when `relationshipStamp()` changes or on `refresh()`, and they drop a late reply.

The tag counts load after a delay (150 ms). The old counts stay on show until then. A bad search query gives empty counts.

### Manage tags page

- The selected tag is in the path (`/tags/:id`). Links to a tag open it on this page, and Back and Forward move between tags.
- The view (focus, depth, filters, query, category) stays in memory when the user leaves the page. The page opens on the full tree with the categories closed.
- The tag page is in a `{#key}` block on the selected id. Keep it so: `TagDetailPage` does not reset its edit state when `id` changes.
- A drag of one tag onto another opens a menu: move, add as parent, or add as component. A **move** adds the new parent first, then removes the other parents, so a rejected parent leaves the tag as it was. `wouldCycle` disables a choice that makes a cycle.
- A drag onto the root area removes all parents.
- Escape closes the drop menu only, not the graph modal below it.

### Tag browser

The category path box has three states (`CategoryPath`): `null` (no choice: the list of common tags), `[]` (the root: the full tree), or category ids from the top down. A typed path such as `People/Actors/` selects a category. Text without `/` selects nothing.

A category is directly in another when no other category is between them on a parent path. Plain tags between them do not count. A category is a display hint only.

The common list holds the most used tags that are not categories. With counts it uses the counts of the view or selection, else the total counts. A search shows the matching tags and their ancestors. A tag with two parents has two rows, so row keys are paths such as `/3/8`.

`reveal(tagId)` opens the parents of a row, changes the category when the tag is not in it, and scrolls to the row.

### Graph

`neighborhood` picks the tags around a focus tag: all ancestors, descendants to `depth` levels, and optionally components, owners, and links in both directions. Without a focus, `overview` takes related tags level by level from the roots, up to a cap (40 in the small graph) and reports the number left out.

`layoutGraph` puts each target in a column to the right of its source. All parent edges set the columns. A component or link edge sets columns only when one of its ends has no parent edge in the view. Two tags that link to each other get one edge marked `mutual`.

### Tag page

The tag page reloads on `relationshipStamp()` without a loading state. A reload keeps the unsaved text in the alias and value rows (`lib/tag/drafts.ts`); rows with no edit take the new server text. The open tab stays the same when the user moves to another tag.

`EditTagModal` edits the same data (color, category, aliases, relationships, values) as the tag page, with its own copy of the logic. Change both together. It also keeps unsaved text when it loads the tag again.

An alias keeps one primary. To clear the primary flag, the client promotes another alias.

### Wiki

The wiki is markdown. `WikiEditor` uses Tiptap with the `Markdown` extension and a `tagLink` node that reads and writes `[[target]]` or `[[target|label]]`. The node keeps the text between the brackets as written, so a save does not change the markdown. A link that matches no tag shows as plain text. The editor has no underline, because markdown has no form for it.

- Read-only mode shows the saved text and drops unsaved edits on Cancel. Edit mode saves with the button or Ctrl+S.
- `[[` opens tag suggestions. The link uses the alias that the user typed.
- A click on a link opens the tag in read-only mode. A link chip has the `data-context="tag"` attributes, so the context menu works on it.
- The server adds and removes plain relationships on save. Call `notifyRelationshipChanged()` after a save.

`WikiContent` renders the same subset without Tiptap. Exemplar descriptions and LLM recommendations use it.

### Exemplars

The **Exemplars** tab has the two galleries (examples and non-examples). The strip below the wiki is a preview of it and does not show load errors. The user can add files from `BrowseFilesModal` (files and folders). The client adds at most 200 files at a time and says so. An order change moves one tile and sends the full order of that gallery.

`ExemplarModal` makes or edits one exemplar from a file or a tag. It loads the stored description of the chosen tag.

### Color field

`TagColorField` takes the own color (`null` inherits) and the inherited color to show. It reports a new own color, or `null` to inherit.

## Rules

- Keep Tiptap out of the main bundle. `TagDetailPage` loads `WikiEditor.svelte` with a dynamic `import()`. Import only its type elsewhere.
- Every link in a wiki passes `isSafeHref`: `http`, `https`, `mailto`, or a same-site path. `//host` and `/\host` fail, because a browser reads them as another host. Both renderers use it.
- After a write, call `notifyRelationshipChanged()`.
- Show write controls only when the user has `canCreateTag`. The server checks again.
- Graph and browser logic goes in the pure `.ts` files, with tests.

## How to extend

- **A new relationship type in the graph:** add it to `buildIndex`, `neighborhood`, the edge list in `model.ts`, the layout rank rule, and the inspector.
- **A new tag field:** update `TagDetailPage`, `EditTagModal`, `tagStore.svelte.ts`, and the export (see [tags.md](../server/tags.md)).
- **New markdown syntax in the wiki:** add it to `wikiEditor.ts` and to `wiki.ts`, so both renderers agree.

## Tests

`model.test.ts`, `browse.test.ts`, `wiki.test.ts`, and `wikiEditor.test.ts` cover the pure logic. `ManageTagsPage.test.ts`, `TagDetailPage.test.ts`, `EditTagModal.test.ts`, and the exemplar tests cover the components. jsdom has no layout, so the editor shows its suggestion list below the editor there.
