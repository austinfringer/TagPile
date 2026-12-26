# Tags

## Purpose

The tag data model, colors, wiki links, exemplars, and the code of tag export and import. The routes are in [api.md](api.md). The query language is in [../search.md](../search.md). Files, visibility, and migrations are in [data-model.md](data-model.md).

## Files

All paths are in `server/src/db/`.

| File                     | Holds                                                    |
| ------------------------ | -------------------------------------------------------- |
| `tagging_operations.ts`  | Tags, aliases, instances, values, the closure, tag reads |
| `tag_colors.ts`          | Color inheritance                                        |
| `wiki_links.ts`          | `[[link]]` parsing and the relationships they make       |
| `exemplar_operations.ts` | Exemplars                                                |
| `tag_transfer.ts`        | Tag export and import                                    |

The schema is in `migrations.ts`, which is the source of truth.

## Concepts

There are tags, instances, and values.

- A **tag** is an entry of one library, with one or more aliases. A tag can be marked as a **category**. This is a UI hint for organizing tags and for disambiguation. It has no effect on search.
- An **instance** is a tag applied to a **subject**. A subject is a file or another tag. There is at most one instance per `(subject, tag)`.
- A **value** is a piece of typed data attached to an instance. An instance can have any number of values, of any kinds, including several of the same kind.

Depth is fixed: `subject -> instance -> values`. Values do not have values.

File instances and tag instances have the same shape and live in parallel tables (`file_tag_*` and `tag_tag_*`). The tables are separate because they have different foreign keys, different allowed value kinds, and different checks (cycles only matter for tags), and because a file search never has to scan tag-tag rows.

A file belongs to one library (`files.library_id`), so all the tags of a file are tags of that library.

### Value kinds

| Kind        | Holds                                                   | On          | Example                                                 |
| ----------- | ------------------------------------------------------- | ----------- | ------------------------------------------------------- |
| `text`      | free text                                               | files, tags | `Description:"..."`, `Title:"The thing"`, `Cat:"Mario"` |
| `number`    | numeric value                                           | files, tags | `Page:4`, `Rating:8`                                    |
| `tag`       | a reference to another instance on the same subject     | files, tags | `Author:Tolkien`, `Cat:Orange`                          |
| `anchor`    | a place in the file: time range, region, or both        | files       | grandma at 00:05:30, at (x, y, w, h)                    |
| `parent`    | marks the applied tag as a parent of the subject tag    | tags        | `mario` tagged `character` with `parent`                |
| `component` | marks the applied tag as a component of the subject tag | tags        | `mario` tagged `overalls` with `component`              |

- The kind lives on the value, not on the tag. Any tag can hold any kind.
- If an instance has two values of the same kind, they are treated the same: shown as a list and searched as a group. If the UI must tell them apart, promote that meaning to its own tag.
- Anchor time is `t_start`/`t_end`. Anchor region is `rx, ry, rw, rh`, stored as fractions from 0 to 1 so it works at any image size. An anchor has a time part, a region part, or both.
- When the user adds a value in the UI, the default kind is the kind this tag uses most in the library. The user can pick any kind.

#### `tag` values reference instances, not tags

A `tag` value on instance `(file, A)` points at another instance `(file, B)` on the same file. It does not point at tag `B` directly. So `Cat:Orange` means: the file is tagged `Cat`, the file is tagged `Orange`, and the `Cat` instance has a value that points at the `Orange` instance.

Consequences:

- When the user adds `Cat:Orange` and `Orange` is not yet on the file, the server applies `Orange` first, then adds the value.
- Every tag used as a value is also applied to the file. So a bare search for `orange` finds the orange cat.
- Removing the `Orange` instance removes every value that points at it (foreign key cascade). Removing `Cat` removes the `Cat` instance and its values; `Orange` stays applied.
- Chains are possible: `Mario -> Shorts -> Blue`. Everything needed to draw the hierarchy is in the instances and values of one file, so the client can build it with no extra queries.

### Tag-tag relationships

A tag can be tagged. `tag_tag_relationships(subject_tag_id, tag_id)` is an instance of `tag_id` applied to `subject_tag_id`. Both tags must be in the same library. A tag cannot tag itself. These instances take `text`, `number`, and `tag` values like file instances do, plus two kinds that change behavior: `parent` and `component`.

#### `parent`

`mario` tagged `character` with a `parent` value makes `character` a parent of `mario`.

- One way. `character` knows nothing about `mario` except through the closure table.
- Transitive in search. `character` matches files tagged `mario`. The file row only holds `mario`; nothing is copied.
- No cycles. Adding parent `P` to tag `T` is rejected if `P = T` or if `T` is already an ancestor of `P`. This is one lookup in the closure table, in the same transaction as the write.
- Multiple parents are allowed (a DAG, not a tree). A parent can be marked `primary`. A tag has at most one primary parent.
- Disambiguation in the UI, when several tags share a name: show the primary parent; else the nearest ancestor that is a category; else any parent.
- Components are not inherited through parents. A child brings only its own components.

#### `component`

`mario` tagged `overalls` with a `component` value makes `overalls` a component of `mario`.

- Flattened on apply. When `mario` is applied to a file, `overalls` is also applied as its own instance.
- Independent after apply. The user can remove `overalls` (or the link value) without a change to `mario` or anything else. Removing `mario` removes the link value; `overalls` stays applied.
- If `overalls` is already on the file, no new instance is made. Only the link value is added if it is missing. There is at most one link for each pair of instances.
- Components apply at apply time only. A later change to the components of a tag does not change the files that already have the tag.
- Payload settings:
  - `recursive`: if true, `overalls` also brings along its own components, each linked to `overalls`. The walk follows the flag at each hop and keeps a visited set. Because there is one instance per `(file, tag)`, the walk stops even if the component graph has a cycle. Cycles are allowed here.
  - `attributed` (default true): if true, the `overalls` instance gets a `tag` value that points at the `mario` instance. The UI shows `overalls` as a subtag of `mario`, and `overalls:mario` matches. If false, no link value is added.
  - `recursive` defaults to false.

Components attach the tags that usually come with a main tag, so tagging is fast, and the user can still fine-tune the result. Example: a character and the outfit they usually wear.

## Tags and aliases

| Column                 | Holds                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tags.is_category`     | The category flag.                                                                                                                                                     |
| `tags.file_count`      | The number of direct file instances of the tag. `tagFile` and `untagFile` keep it current, so lists and autocomplete need no count. Tag-on-tag instances do not count. |
| `tags.color`           | A CSS color string, or `NULL`. A `NULL` color inherits (see below).                                                                                                    |
| `tags.wiki_text`       | The Markdown text of the tag page. See [Wiki links](#wiki-links).                                                                                                      |
| `aliases.text`         | One name of the tag. Trimmed, not empty, and not `*`.                                                                                                                  |
| `aliases.is_primary`   | The primary alias is the name of the tag in lists and replies. A unique partial index allows at most one per tag.                                                      |
| `aliases.is_shorthand` | Marks one alias as the short name of the tag. The write path keeps at most one per tag.                                                                                |
| `aliases.library_id`   | A copy of `tags.library_id`, so that a name lookup needs no join.                                                                                                      |

- Primary alias: a new tag gets its first alias as the primary alias. When the primary alias is deleted, the oldest other alias becomes the primary alias. A tag always has at least one alias.
- Shorthand alias: the flag is stored, edited on the tag page and in the Edit tag dialog, and kept in the tag export. No other code reads it now. When the user marks an alias as shorthand, the client also clears its primary flag. If that alias was the primary alias, the oldest other alias becomes the primary alias.

## Colors

A tag with a `NULL` color shows the color of its primary parent, else of the parent with the oldest parent value. That parent can inherit too, so the walk goes up until it finds a color or a root (at most 64 steps). When no tag on the chain has a color, the resolved color is `null` and the client uses its default.

The server resolves the color when it reads it (`resolveTagColors`), so a change to a parent shows at once on every descendant that inherits. Pass a new query that returns a tag color through `withInheritedColors` or `resolveTagColors`.

## Wiki links

A wiki link is `[[target]]` or `[[target|label]]`. The client parser uses the same form. A link in inline code or a fenced block is text.

- A target is a tag id of the library, else an alias (case-insensitive). An alias that more than one tag has, a target that names no tag, and a link to the tag itself give no link.
- `createTag` and `updateTag` call `syncWikiLinks` in the transaction that writes the wiki. A new link adds a relationship without values. An existing relationship stays as it is.
- When a link leaves the wiki, its relationship goes only if it is **bare**: no value on it, and no value points at it.
- Provenance (which relationship a link made) is postponed. It must cover all changes, not only links.

## Exemplars

An exemplar marks a file as an example (`positive`) or a non-example (`negative`) of one tag, for the tag wiki and for agent workflows.

- The data is per tag, so per library. Nothing goes on `files`.
- There is one row for each (tag, file), so a file is never both.
- `position` orders one gallery (one tag and one polarity). A new row, or a change of polarity, goes to the end.
- A write checks that the tag and the file are in the library. A read goes through `getFileSummaries`, so it returns no file of another library.
- An agent workflow reads exemplars and never writes them.

## Export and import

The format, checks, and import rules are in [../tag-export.md](../tag-export.md). The export holds no data that is attached to a file.

- When you add a tag field or a value kind, add it to `exportTags`, `parseTagExport`, and `importTags`.
- The import creates the tags parent first, then adds relationships and values, then writes the wikis of the created tags, then checks alias uniqueness for every tag. The wiki step runs no link sync, because the relationships of the links are in the export. The parent sort uses an explicit stack, so that a deep hierarchy does not overflow the call stack.
- The app-wide `express.json()` skips `TAG_IMPORT_PATH` (`routes/libraryTags.ts`), so the route parses its 50 MB body after the auth and capability checks.

## Tables

`tag_id` is always the applied tag. The subject is `file_id` or `subject_tag_id`.

| Table                                             | Holds                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `tags`, `aliases`                                 | Tags and their names (see above).                                                          |
| `file_tag_relationships`, `tag_tag_relationships` | Instances. Primary key `(subject, tag_id)`. A tag cannot tag itself.                       |
| `file_tag_values`, `tag_tag_values`               | The base row of each value: subject, tag, and `kind`.                                      |
| `file_tag_value_<kind>`, `tag_tag_value_<kind>`   | One payload row for each value, in the table for its kind.                                 |
| `tag_ancestors`                                   | Closure over `parent` values, with a self row for each tag. No depth column (it is a DAG). |
| `tag_exemplars`                                   | Files that are an example (`positive`) or a non-example (`negative`) of a tag, in order.   |

- `kind` has no `CHECK`, because SQLite cannot change a `CHECK` without a table rebuild. A new kind is a new payload table (see [How to extend](#how-to-extend)).
- A `tag` payload copies the subject id from the base row, so its foreign key `(subject, ref_tag_id)` enforces "an instance on the same subject". Deleting the referenced instance deletes the value.
- The unique partial index `idx_ttv_structural` allows at most one `parent` value and one `component` value per tag instance. `idx_ttv_parent_primary` allows at most one primary parent per tag.

## Parents and names

- A tag can have several parents. Paths like `pet/mario` and `character/mario` can both exist and point at different tags.
- Alias text must be unique among siblings: no two tags that share a parent can share an alias, and no two root tags (tags with no parent) can share an alias. With several parents there is no single `(library, parent, text)` key, so the database keeps a plain index on `aliases (library_id, text)`, and the write path checks uniqueness in the same transaction as the parent change or alias change.
- A name with query syntax characters must be quoted in a query (see [../search.md](../search.md#quotes)). The text `*` on its own is reserved and cannot be an alias.
- A path `a/b/c` resolves to tags named `c` that have an ancestor named `b` that has an ancestor named `a`. This is one flat query that joins `tag_ancestors` once per segment, so a path still works if a tag moves one level deeper.
- Update `tag_ancestors` in the same transaction when a `parent` value is added or removed, or when a tag is deleted. After a removal, rebuild the rows of the subject tag and all its descendants from the `parent` values that remain, not from the old closure rows.
- When a tag loses its last parent, check its aliases against the root tags. `untagTag` and `deleteTag` refuse with `ConflictError` on a clash.
- "Search a parent, get its descendants" is one join, with no recursive lookups:
  `file_tag_relationships JOIN tag_ancestors ON descendant_id = tag_id WHERE ancestor_id = ?`
- The closure table applies to `ref_tag_id` too. If Person is a child of Creator, `author:creator` matches `Author:Person`.

## Implementation notes

- Writing a value is two inserts in one transaction: the base row, then the payload row. The write functions in `tagging_operations.ts` keep "exactly one payload row, in the right table"; the database does not.
- A foreign key cascade removes only the payload row of a `tag` value. When you remove an instance or a tag, delete the base rows of the `tag` values that point at it first (`untagFile`, `untagTag`, `deleteTag`).
- A `tag` value cannot point at its own instance, and one instance cannot hold two `tag` values with the same target.
- An anchor time needs `tStart >= 0` and `tEnd >= tStart` when given. A region needs all four fields, each from 0 to 1, with `rx + rw <= 1` and `ry + rh <= 1`.
- Both tags of a `tag_tag_relationships` row, and `ref_tag_id`, must be in the library of `tag_id`. The route checks this.
- Applying a tag to a file is one transaction: the instance, then the `component` walk (with the visited set) and its link values, then the `attributed` back-links.
- The client builds the hierarchy of a file from its instances and values alone. No server-side graph walk is needed.
- Save over, merge, and detach copy tags, values, and exemplars between files. See [data-model.md](data-model.md#copy-file-data).

## How to extend

A new value kind needs: a payload table in a new migration, a read and a write in `tagging_operations.ts`, a branch in `copyFileData`, the search filter ([search.md](search.md)), and, for tag values, the export and import.

## Tests

`tagging_operations.test.ts`, `tag_colors.test.ts`, `wiki_links.test.ts`, `exemplar_operations.test.ts`, and `tag_transfer.test.ts` in `server/src/db/`.

## Deferred

- A nullable `key_tag_id` on values, to label them (`Cat { Name:"Mario", Color:Orange }`).
- More than one instance of a tag on a subject.
- Components inherited through parents.
