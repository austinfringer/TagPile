# Tags

The tag data model, for developers. The schema is in `server/src/db/migrations.ts`, which is the source of truth. The code is in `server/src/db/tagging_operations.ts`.

For the query language, see [search.md](search.md).

## Data model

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

- Flattened on apply. When `mario` is applied to a file, `overalls` is also applied as its own instance. The `overalls` instance gets a `tag` value that points at the `mario` instance. The UI shows this as `overalls` being a subtag of `mario`.
- Independent after apply. The user can remove `overalls` (or the link value) without a change to `mario` or anything else. Removing `mario` removes the link value; `overalls` stays applied.
- If `overalls` is already on the file, no new instance is made. Only the link value is added if it is missing.
- Components apply at apply time only. A later change to the components of a tag does not change the files that already have the tag.
- Payload settings:
  - `recursive`: if true, `overalls` also brings along its own components, each linked to `overalls`. The walk follows the flag at each hop and keeps a visited set. Because there is one instance per `(file, tag)`, the walk stops even if the component graph has a cycle. Cycles are allowed here.
  - `attributed`: if true, the `mario` instance also gets a `tag` value that points at the `overalls` instance. Then `mario:overalls` matches as well as `overalls:mario`.

Components attach the tags that usually come with a main tag, so tagging is fast, and the user can still fine-tune the result. Example: a character and the outfit they usually wear.

## Tags and aliases

| Column                 | Holds                                                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tags.is_category`     | The category flag.                                                                                                                                                                                  |
| `tags.file_count`      | The number of direct file instances of the tag. `tagFile` and `untagFile` keep it current, so lists and autocomplete need no count. Tag-on-tag instances do not count.                              |
| `tags.color`           | A CSS color string, or `NULL`. A `NULL` color inherits (see below).                                                                                                                                 |
| `tags.wiki_text`       | The Markdown text of the tag page. A `[[id]]`, `[[id\|label]]`, or `[[alias]]` link makes a bare relationship to that tag. An alias link works only when one tag has that alias (case-insensitive). |
| `aliases.text`         | One name of the tag. Trimmed, not empty, and not `*`.                                                                                                                                               |
| `aliases.is_primary`   | The primary alias is the name of the tag in lists and replies. A unique partial index allows at most one per tag.                                                                                   |
| `aliases.is_shorthand` | Marks one alias as the short name of the tag. The write path keeps at most one per tag.                                                                                                             |
| `aliases.library_id`   | A copy of `tags.library_id`, so that a name lookup needs no join.                                                                                                                                   |

- Color inheritance (`server/src/db/tag_colors.ts`): a tag with a `NULL` color shows the color of its primary parent, else of the parent with the oldest parent value. That parent can inherit too, so the walk goes up until it finds a color or a root. The server resolves the color when it reads it, so a change to a parent shows at once on every descendant that inherits.
- Primary alias: a new tag gets its first alias as the primary alias. When the primary alias is deleted, the oldest other alias becomes the primary alias. A tag always has at least one alias.
- Shorthand alias: the flag is stored, edited on the tag page and in the Edit tag dialog, and kept in the tag export. No other code reads it now. When the user marks an alias as shorthand, the client also clears its primary flag. If that alias was the primary alias, the oldest other alias becomes the primary alias.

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

- `kind` has no `CHECK`, because SQLite cannot change a `CHECK` without a table rebuild. A new kind is a new payload table plus an entry in the kind registry of the server.
- A `tag` payload copies the subject id from the base row, so its foreign key `(subject, ref_tag_id)` enforces "an instance on the same subject". Deleting the referenced instance deletes the value.
- The unique partial index `idx_ttv_structural` allows at most one `parent` value and one `component` value per tag instance. `idx_ttv_parent_primary` allows at most one primary parent per tag.

## Parents and names

- A tag can have several parents. Paths like `pet/mario` and `character/mario` can both exist and point at different tags.
- Alias text must be unique among siblings: no two tags that share a parent can share an alias, and no two root tags (tags with no parent) can share an alias. With several parents there is no single `(library, parent, text)` key, so the database keeps a plain index on `aliases (library_id, text)`, and the write path checks uniqueness in the same transaction as the parent change or alias change.
- Alias text that contains `/`, `:`, `?`, or `~` must be quoted in a query. The text `*` on its own is reserved and cannot be an alias.
- A path `a/b/c` resolves to tags named `c` that have an ancestor named `b` that has an ancestor named `a`. This is one flat query that joins `tag_ancestors` once per segment, so a path still works if a tag moves one level deeper.
- Update `tag_ancestors` in the same transaction when a `parent` value is added or removed, or when a tag is deleted. Rebuild the rows for the subject tag and all its descendants.
- "Search a parent, get its descendants" is one join, with no recursive lookups:
  `file_tag_relationships JOIN tag_ancestors ON descendant_id = tag_id WHERE ancestor_id = ?`
- The closure table applies to `ref_tag_id` too. If Person is a child of Creator, `author:creator` matches `Author:Person`.

## Implementation notes

- Writing a value is two inserts in one transaction: the base row, then the payload row. The kind registry (`kind -> payload table, validate, read, write`) enforces "exactly one payload row, in the right table"; the database does not.
- Both tags of a `tag_tag_relationships` row, and `ref_tag_id`, must be in the library of `tag_id`. The route checks this.
- Applying a tag to a file is one transaction: the instance, then the `component` walk (with the visited set) and its link values, then the `attributed` back-links.
- The client builds the hierarchy of a file from its instances and values alone. No server-side graph walk is needed.
- Tags, values, and exemplars belong to the file, and a file belongs to one library. When the content of a path changes (save over), the scan moves the location to the file of the new content (`moveLocation`), copies the tags, values, and exemplars to it (`copyFileData`), and deletes the old file when it has no location left (`deleteFileIfEmpty`). A merge and a detach also use `copyFileData`.

## Deferred

- A nullable `key_tag_id` on values, to label them (`Cat { Name:"Mario", Color:Orange }`).
- More than one instance of a tag on a subject.
- Components inherited through parents.
