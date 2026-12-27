# Search and folder queries

How the server turns a query into SQL, lists folders, completes a query, and collapses sets. Users read [the query language](../search.md). The routes are in [api.md](api.md).

## Files

| File                         | Holds                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `db/search_operations.ts`    | Tokenizer, parser, SQL compiler, `search`, tag counts, autocomplete          |
| `db/folder_operations.ts`    | Folder listing, folder info, subfolder names, preview pins                   |
| `db/folder_paths.ts`         | `parseApiPath`, `toStoredPath`, `toApiPath`, `baseName`, `childRange`        |
| `db/set_operations.ts`       | `groupBySets`, `searchEntries` (set storage: [data-model.md](data-model.md)) |
| `routes/libraryFiles.ts`     | `/files`, `/autocomplete`                                                    |
| `routes/libraryFolders.ts`   | `/folders` routes                                                            |
| `routes/librarySelection.ts` | `/selection` routes and `/tag-counts`                                        |

All paths are under `server/src/`.

## The query compiler

1. `parseQuery` makes `{ expr, sorts, groupBys }`. `expr` is a tree of `and`, `or`, `not`, and selectors. It is `null` for a query with no terms.
2. `compileSearch` makes `{ where, orderBy, sorts, sortsFilteredField }`. `where` is a predicate over an outer `files` row. The caller adds the library check and a tiebreak. `search`, tag counts, and the folder view all use it.
3. `search` adds `files.library_id = ?`, orders by the sort terms and then `file_id` (so that pages do not overlap), and pages. With no terms, the count reads only the `(library_id)` index.

Rules of the parser:

- A chain `a:b:c` becomes `a:b and b:c`. A `?kind` goes to the last pair.
- A command (`sort:`, `group_by:`) is valid only at the top level.
- A quoted value matches text only. A quoted specifier is never a path or file information.

Rules of the compiler:

- It resolves tag names to ids before it builds the SQL, so the SQL holds only tag ids. A path `a/b/c` walks `tag_ancestors`, so the depth does not matter.
- An unknown tag compiles to `0 = 1`. It is not an error.
- A bare term reads `file_tag_relationships` only. A tag that is used as a value is also on the file, so no value lookup is necessary.
- A filter with no quotes and no `#` or `~` tries each kind that it parses as: text, number, and tag. `group_by` throws `SearchSyntaxError`.
- File information reads `locations`. Each term checks the locations on its own, so two terms can match different locations of one file.
- `dir:` is a range scan on the paths (see [Folder paths](#folder-paths)).
- `set` counts the other files in the sets of a file. A file in no set has no row. So when 0 passes the comparison (for example `set:<2`), the SQL excludes the files that fail, with `NOT IN`.
- A file with no recorded time sorts last in both directions.

## Performance rules

- A tag term with a value filter or a `?kind` compiles to `files.file_id IN (SELECT v.file_id FROM file_tag_values v ...)`. Keep this subquery uncorrelated. A correlated subquery runs once for each file. `similar`, `set`, and tag counts follow the same rule.
- `sort:` reads the `sort_*` columns of `files`, each with an index (see [data-model.md](data-model.md#sort-keys)). So a page near the start of a sorted search does not read the whole library. Do not sort by a subquery on `locations`.
- `size:>` and `size:>=` compare `sort_size`, and `<` and `<=` on a time compare its sort key. These give the same files as a check of each location, because the key is the largest size or the earliest time. The other comparisons must check the locations.
- When those other comparisons use the field of the first `sort:`, the matches can all be at the far end of the sort index. Then `search` reads `files NOT INDEXED`, in file order, and sorts the matches.
- The other terms on file information use the covering index `idx_locations_file_filter`. Add a column to this index when you add such a term.
- `dir:` has two forms. An `IN` list is fast for a small folder, and for a read of all matches (`readsAll`: a count or a deep page). `EXISTS` is fast for the first pages of a folder with more than `SMALL_DIRECTORY` locations.
- `countFiles` keeps the last totals in memory. It drops them after each write, by this connection (`total_changes()`) or another one (`data_version`). It does not keep a total in a transaction, because a rollback does not change `total_changes()` back.
- Keep `optimizeDatabase()` (`PRAGMA optimize`, `db/index.ts`): one time after the database opens (with `allTables`), after each job, and before close. Without statistics, SQLite can pick a slow index.
- The folder queries use the covering index `locations (library_id, path, missing, extension, file_id)`. When there are no query terms, they do not join `files`, so that the index holds every column.

## Folder paths

There is no folder table. A folder is a prefix of `locations.path`, and it exists when at least one location, missing or not, is below it. The root always exists.

- The API form uses `/`, with no leading or trailing `/`. `''` is the root. The stored form uses `Path.sep`. Convert at the route with `parseApiPath` and `toStoredPath`.
- `parseApiPath` returns `null` for `.` or `..` segments, a drive letter, or a NUL character.
- `childRange(dir)` gives the bounds `path >= lo AND path < hi`. `hi` replaces the last separator with the next character, so `a/` to `a0` holds `a/x` and not `ab/x`. The root has no upper bound.
- `offset` counts characters, not UTF-16 code units, because SQLite `substr` counts characters.

## Folder listing

`listFolder` returns one page: subfolders first, then direct files. Each location is one entry.

- A query filters the locations below the folder by their file. A subfolder with no matching location does not show.
- Names sort by ASCII case-insensitive order, then by the exact name. With `sort:`, a subfolder sorts by the sum of the file sizes, the latest `modified_at`, or the earliest `created_at` of the matching locations below it. A file sorts as in `search`: by the values of the whole file, not of this location.
- A subfolder shows the pinned files of `folder_previews`, or up to 4 different present direct files with a previewable extension that match the query, by path. A query does not filter pins. A pin goes when its file has no location left in the library.

`scanDirectory` finds the subfolders in one of two ways:

- With terms or `sort:` commands, one grouped pass over the matching locations.
- Else a skip scan: find the first location of a subfolder, then jump past its subtree. This is fast for a few large subfolders and slow for many small ones. After each window of `SKIP_WINDOW` skips, the scan counts the rows that it skipped. When they are few (`ROWS_PER_SKIP`), it reads the rest in one grouped pass. The window ends at the end of a subtree, so no subfolder is in both parts.

## Sets in search and folders

`GET /files?sets=1` and `GET /folders?sets=1` show a set as one entry. `groupBySets` makes a set entry only when 2 or more different matching files are in the set. The entry takes the place of its first match, and the first match is the cover. A file in several such sets shows in each. A file in such a set does not also show alone.

- `searchEntries` pages the entries of a search. It first reads only the matching files that are in a set (`inSets`), and makes the set entries from them. Then it reads the matching ids up to the page, puts each set at its first file, and drops the other files of the set. `total`, `limit`, and `offset` count entries.
- For an offset of `DEEP_OFFSET` or more, it also gets the total. When the page is in the second half, it reads the ids from the end (`fromEnd`), so the last pages are as fast as the first.
- A folder makes a set entry when 2 or more of its files have a direct location there. The entry then holds all the matching files of the set: first the files of the folder, then the others with their shown location. It does not follow the file system, so that the variants stay in one element.
- With `sets=1`, when the library has a set or a file has two locations directly in the folder, the folder view shows each file one time. `total` then counts entries, so each page reads all direct files, also a page with only subfolders.

## Autocomplete

`autocomplete` completes the last token of the string. It returns `{ from, to, completions }`.

- It has its own tokenizer, which keeps positions and reads an open quote as part of a word. So an incomplete query does not throw. Keep it in step with the strict tokenizer.
- The token before the last word gives the context: `?` gives value kinds; `:` gives sort fields, `type` or `extension` values, folder paths for `dir:`, or tags for a value; anything else gives tags, names of file information, commands, and keywords.
- Tag matches use an alias prefix, without regard to case. Order: shortest alias, then `file_count`. After `a/`, it offers only tags below `a` whose alias needs no quotes, because a path segment cannot be quoted.
- With a prefix, the built-in names come before the tags, so that tags cannot push them out of the limit.
- A `dir:` completion matches with case, like the `dir:` term. It ends with `/`, unless it needs quotes.

`quoteWord` quotes a suggestion that the search would not read back as the same word. In the tag position, this includes the keywords and the names of file information. Keep `quoteTagName` (`client/src/lib/browse/query.ts`) in step with it.

## Tag counts

`/tag-counts` counts direct tag instances on the files of a query (all pages) or of a selection (at most `MAX_COUNT_FILES` files; then `truncated` is `true`).

## How to extend

- A new file information name: add it to `MetadataField`, `METADATA_FIELDS`, and `compileMetadataSelector`; add its value completions to `autocomplete`; update [the query language](../search.md).
- A new value kind: add it to `ValueKind`, `VALUE_KINDS`, and `compileFilter`. The tag model is in [tags.md](tags.md).
- A new sort field: add it to `SortCommand`, `SORT_FIELDS`, `compileSearch`, and the folder sort keys (`DirKeys`, `keyOf`).

## Tests

`db/search_operations.test.ts`, `db/folder_operations.test.ts`, `db/folder_paths.test.ts`, `routes/libraryFiles.test.ts`, `routes/libraryFolders.test.ts`, `routes/librarySelection.test.ts`, `routes/librarySets.test.ts`.
