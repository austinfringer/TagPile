# Library-scoped tag, file, and search API

All routes are under `/api/libraries/:libraryId`. The `libraryScope` middleware (`server/src/routes/libraryScope.ts`) resolves the library and the caller's role:

- A caller who is not a member gets `404 { error: 'Library not found' }`.
- A caller whose role does not have the capability gets `403`.
- A file or tag id outside the library gets `404`.
- Errors are JSON: `{ error, opIndex?, fileId?, tagId? }`. `400` = bad input or query syntax, `404` = not found, `409` = conflict (cycle, sibling alias clash, last alias, duplicate value).

Client wrappers are in `client/src/lib/api.ts`.

## Search and autocomplete (`can_read`)

| Method | Path                              | Response                                                                                                                                                                                                                                                                                                                                                |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/files?q=&limit=&offset=&count=` | `{ total, files: FileSummary[] }`. `limit` defaults to 100 and is clamped to 500. `count=0` skips the count of all matches and gives `total: null`. Use it for the pages after the first page of a search.                                                                                                                                              |
| GET    | `/autocomplete?q=&limit=`         | `{ from, to, completions: [{ text, kind, tagId?, fileCount?, parent?, primary?, color? }] }`. `limit` defaults to 10, max 50. Only the last token at the end of `q` is completed. Replace `q.slice(from, to)` with `text`. `primary` is the tag's primary alias when the match came through a secondary alias. `color` is set when the tag has a color. |

`FileSummary` = `{ fileId, name, path, type, extension, size, missing, locationCount, variantCount, coverLocationId }`. `variantCount` is the number of distinct content hashes. `coverLocationId` is the shown location.

## Files

| Method | Path                                | Capability      | Response                                                                                                                                                                                                                                    |
| ------ | ----------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/files/:fileId`                    | `can_read`      | `{ file, locations, instances, tags }`. Each location is `{ locationId, path, missing, extension, type, createdAt, modifiedAt, contentHash, size, width, height, isCover }`. Exactly one location has `isCover: true` (the shown location). |
| POST   | `/files/query`                      | `can_read`      | Body `{ ids (1–500), include?: ['locations', 'instances'] }`. Response `{ files, notFound, tags? }` (`tags` included when `include` has `'instances'`).                                                                                     |
| PUT    | `/files/:fileId/tags/:tagId`        | `can_tag_files` | `204`. Idempotent. Component tags come along.                                                                                                                                                                                               |
| DELETE | `/files/:fileId/tags/:tagId`        | `can_tag_files` | `204`                                                                                                                                                                                                                                       |
| POST   | `/files/:fileId/tags/:tagId/values` | `can_tag_files` | Body `{ kind: 'text', text }`, `{ kind: 'number', number }`, `{ kind: 'tag', refTagId }` or `{ kind: 'anchor', anchor: { tStart?, tEnd?, rx?, ry?, rw?, rh? } }`. Response `201 { value }`. The tag must already be on the file.            |
| PATCH  | `/files/:fileId/values/:valueId`    | `can_tag_files` | Body `{ kind, ... }` matching the value's kind. Response `200 { value }`.                                                                                                                                                                   |
| DELETE | `/files/:fileId/values/:valueId`    | `can_tag_files` | `204`                                                                                                                                                                                                                                       |
| POST   | `/files/batch`                      | `can_tag_files` | Body `{ fileIds (1–500), ops (1–50) }`. Response `{ files: FileSummary[] }`.                                                                                                                                                                |

Each instance in `GET /files/:fileId` and in `POST /files/query` has `exemplar`: `'positive'` or `'negative'` when the file is an exemplar of that tag, else `null`.

Batch ops: `{ op: 'tag', tagId }`, `{ op: 'untag', tagId }`, `{ op: 'addValue', tagId, value }` (applies the tag first), `{ op: 'clearValues', tagId }`. The server checks every id and op first, then runs all ops in one transaction. One failure rolls back everything, and the error body names `opIndex` and `fileId`.

## Selections

A selection is `{ fileIds?: number[], directories?: string[], query?: string }`. A directory is an API folder path (`''` is the library root). The `query` filters the files in `directories` only, not `fileIds`. The server reads the scanned locations (not the disk), skips missing locations, and counts each file one time.

| Method | Path                 | Capability      | Request and response                                                                                                                                                                                                                                                                                                             |
| ------ | -------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/selection/resolve` | `can_read`      | Body `{ selection, limit }` (`limit` 0 to 5000). Reply `{ total, files: FileSummary[] }`. `files` holds the first `limit` files. `limit: 0` counts only.                                                                                                                                                                         |
| POST   | `/selection/batch`   | `can_tag_files` | Body `{ selection, ops }`. Only `tag`, `untag`, and `addValue` ops (max 50). `addValue` applies the tag, then adds the value only when the file does not have an equal text, number, or tag value. Every tag must belong to the library. One transaction. Reply `{ fileCount }`. Bad input gets `400`; a foreign tag gets `404`. |
| POST   | `/tag-counts`        | `can_read`      | Body `{ query }` or `{ selection }`. Counts the tags on the files that match a search query (all pages), or on the files of a selection (at most 100000). Reply `{ counts: { [tagId]: number }, truncated, total? }`. Direct instances only.                                                                                     |

Automations: `POST /api/automations/:id/run` also accepts `query`. `AutomationSummary.acceptsQuery` is true for a job that reads the database (llm, json-import). `GET /api/automations?acceptsSelection=1` lists the automations that accept files or directories.

## Folders

The folder view comes from the paths of the locations (`server/src/db/folder_operations.ts`). There is no folder table. A folder exists when at least one location, missing or not, is below it. The root always exists. A folder with no files below it does not show.

A folder path is relative to the library root. It uses `/` between segments and has no leading or trailing `/`. `''` is the root. The server reads `\` as `/` and removes repeated, leading, and trailing `/`. It rejects `.` and `..` segments and drive letters with `400`. Replies give paths in this form.

Each location is one entry. A file with 2 locations in a folder shows 2 times and counts 2 times. Missing locations show and count. The search query `q` filters the locations below the folder by their file, recursively.

| Method | Path                                     | Capability      | Response                                                                                                                                                                                                                                                                                                                                      |
| ------ | ---------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/folders?path=&q=&limit=&offset=`       | `can_read`      | `{ path, total, entries: FolderEntry[] }`. Directories come first, then the direct files. Each group is ordered by the `sort:` commands of `q` (a directory sorts by the total size, latest `modified_at`, or earliest `created_at` of the files below it), then by name. `total` counts both. `limit` defaults to 100 and is clamped to 500. |
| GET    | `/folders/info?path=&q=`                 | `can_read`      | `{ folder: FolderInfo }`                                                                                                                                                                                                                                                                                                                      |
| GET    | `/folders/complete?path=&prefix=&limit=` | `can_read`      | `{ directories: string[] }`: the names of the subfolders that start with `prefix` (case-insensitive). It ignores `q`. `limit` defaults to 10, max 50. An unknown folder gives an empty list.                                                                                                                                                  |
| PUT    | `/folders/previews`                      | `can_tag_files` | Body `{ path, fileIds (1–500) }`. Replaces the pinned preview files of the folder. Each file must have a location in the library, else `404 { error: 'File not found', fileId }`. `204`.                                                                                                                                                      |
| DELETE | `/folders/previews?path=`                | `can_tag_files` | `204`. Removes the pins. It does not check that the folder exists.                                                                                                                                                                                                                                                                            |

An unknown folder gets `404 { error: 'Folder not found' }` (except for `complete` and `DELETE /folders/previews`). Bad query syntax gets `400`.

`FolderEntry` is one of:

- `{ kind: 'directory', path, name, fileCount, missingCount, previewFileIds, pinned }`. `fileCount` and `missingCount` are recursive.
- `{ kind: 'file', locationId, path, name, missing, file: FileSummary, variantCount }`. `variantCount` is the number of distinct content hashes of the file of this location. `missing` is the state of this location. `file.path`, `file.name`, and `file.missing` also come from this location.

`FolderInfo` = `{ path, name, fileCount, directFileCount, directoryCount, missingCount, totalSize, earliestCreated, latestModified, pinnedFileIds, previewFileIds }`. `totalSize` adds the file size one time for each location. `earliestCreated` and `latestModified` are epoch milliseconds or `null`.

Preview files: when a folder has pins, `previewFileIds` holds all of them (in pin order) and `pinned` is `true`. A pin whose file has no location in the library left is ignored. Without pins, `previewFileIds` holds up to 4 present direct files of the folder that can have a preview (an image or video extension) and match `q`, by path. The query does not filter pins.

## Tags

Reads need `can_read`. Writes need `can_create_tag`.

| Method | Path                                   | Response                                                                                                                                                                                                                                                                   |
| ------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/tags?q=&limit=&offset=`              | `{ total, tags: [{ tagId, name, color, isCategory, fileCount, parentName, matchedAlias? }] }`. `q` is an alias prefix. Order: shortest matching alias first (with `q`), then `fileCount` descending. `matchedAlias` is the matched alias when it is not the primary alias. |
| POST   | `/tags`                                | Body `{ alias, color?, isCategory?, parentId?, wikiText? }`. Response `201 { tag: TagDetail }`.                                                                                                                                                                            |
| GET    | `/tags/:tagId`                         | `{ tag: TagDetail }` = `{ tag, aliases, instances, parents, ancestors, children, descendants, tags }`                                                                                                                                                                      |
| PATCH  | `/tags/:tagId`                         | Body `{ color?, isCategory?, wikiText? }`. Response `{ tag }`. A `wikiText` change adds a relationship to each tag that a `[[link]]` names, and removes the bare relationship of a link that left the text.                                                                |
| DELETE | `/tags/:tagId`                         | `204`. `409` when its children would become roots that clash.                                                                                                                                                                                                              |
| POST   | `/tags/:tagId/aliases`                 | Body `{ text }`. Response `201 { tag }`.                                                                                                                                                                                                                                   |
| PATCH  | `/tags/:tagId/aliases/:aliasId`        | Body `{ text?, primary?: boolean, shorthand?: boolean }`. Response `{ tag }`.                                                                                                                                                                                              |
| DELETE | `/tags/:tagId/aliases/:aliasId`        | `204`. `409` for the last alias.                                                                                                                                                                                                                                           |
| PUT    | `/tags/:tagId/parents/:parentId`       | Body `{ primary? }`. `204`. `409` on a cycle or sibling clash.                                                                                                                                                                                                             |
| DELETE | `/tags/:tagId/parents/:parentId`       | `204`                                                                                                                                                                                                                                                                      |
| PUT    | `/tags/:tagId/components/:componentId` | Body `{ recursive?, attributed? }`. `204`. Adds or updates.                                                                                                                                                                                                                |
| DELETE | `/tags/:tagId/components/:componentId` | `204`                                                                                                                                                                                                                                                                      |
| PUT    | `/tags/:tagId/tags/:refTagId`          | `204`                                                                                                                                                                                                                                                                      |
| DELETE | `/tags/:tagId/tags/:refTagId`          | `204`                                                                                                                                                                                                                                                                      |
| POST   | `/tags/:tagId/tags/:refTagId/values`   | Body `{ kind: 'text' \| 'number' \| 'tag', ... }`. Response `201 { value }`.                                                                                                                                                                                               |
| PATCH  | `/tags/:tagId/values/:valueId`         | Body `{ kind, ... }` matching the value's kind. Response `200 { value }`.                                                                                                                                                                                                  |
| DELETE | `/tags/:tagId/values/:valueId`         | `204`                                                                                                                                                                                                                                                                      |
| GET    | `/tags/:tagId/exemplars`               | `{ exemplars: Exemplar[] }`                                                                                                                                                                                                                                                |
| PUT    | `/tags/:tagId/exemplars/:fileId`       | Body `{ polarity, description? }`. `201 { exemplar }` when new, else `200 { exemplar }`.                                                                                                                                                                                   |
| DELETE | `/tags/:tagId/exemplars/:fileId`       | `204`. `404` when the file is not an exemplar of the tag.                                                                                                                                                                                                                  |
| PUT    | `/tags/:tagId/exemplar-order`          | Body `{ polarity, fileIds }`. `204`.                                                                                                                                                                                                                                       |

An exemplar marks a file as an example (`positive`) or a non-example (`negative`) of the tag. `Exemplar` = `{ fileId, polarity, description, position, createdAt, updatedAt, file: FileSummary }`. The `PUT` creates or updates. It changes the polarity of an existing row. An omitted `description` keeps the stored text. The file must have a location in the library (`404` otherwise). The list is ordered `positive` first, then by `position`. `exemplar-order` sets the order of the listed ids. Other ids of the gallery go after them.

Tag colors cascade. A tag with no color of its own (`color: null` in `POST`/`PATCH /tags`) shows the color of its primary parent (else its oldest parent), and so on up the parent chain. The server resolves the color when it reads it, so every `color` in a reply is the resolved color. Tag lists and the tag graph also give `colorInherited: true` for such a tag. `GET /tags/:tagId` gives the own color in `tag.color` and the resolved color in `effectiveColor`.

`GET /tag-graph` returns `{ tags, edges }` for the tag browser and the Manage tags page. `tags` holds every tag of the library, ordered by name: `{ tagId, name, color, isCategory, fileCount, parentName, aliases }`. `edges` holds every tag-tag relationship: `{ subjectTagId, tagId, parent, primary, component, valueCount }`. `valueCount` counts the values that are not `parent` or `component`.

`GET /tag-export` (`can_read`) and `POST /tag-import` (`can_create_tag`) move the tag vocabulary of a library as JSON, without file data. See `TagExport.md`.

Alias text must be unique among siblings (see `tags.md`). The empty text and `*` are rejected.

The global `GET /api/files/:id` stays. It is the cross-library view of one file.

## Content and previews (global routes)

These routes are under `/api`, not under a library. A location is visible when its library is one of the libraries of the user. Any other location gets `404`, the same as an unknown id.

| Method | Path                              | Reply                                                                   |
| ------ | --------------------------------- | ----------------------------------------------------------------------- |
| GET    | `/files/:id/content`              | The bytes of the cover location of the file.                            |
| GET    | `/locations/:locationId/content`  | The bytes of one location, with the same conversion rules.              |
| GET    | `/previews/locations/:locationId` | The thumbnail of the content of one location. `204` when there is none. |

Content replies use `Cache-Control: private, no-cache` and `ETag: "<content hash>"`. A request with a matching `If-None-Match` gets `304`. A file id does not name fixed bytes, because the cover can change. Each asset URL in `POST /previews` has `?v=<first 12 characters of the content hash>`. The asset route ignores `v`.

## File groups and similar images

A merged file is one file with several locations. Each id in a request must be a file of the library, else the reply is `404 { error: 'File not found' }`. Writes need `can_tag_files`. The list needs `can_read`.

- `POST /merges` with `{ fileIds, coverLocationId? }` (2 to 50 distinct positive integers) merges the files into one. It replies `200 { fileId }`. `400` when a cover is not a location of the files.
- `PUT /files/:fileId/cover` with `{ locationId }` sets the shown location. `204`. `400` when the location is not a location of the file.
- `POST /locations/:locationId/detach` moves the locations with the same content hash to a new file with a copy of the tags, and rejects the pair. `200 { fileId }` (the new file). `400` when the file has one version only. `404` when the location is not in the library.
- `GET /similar-candidates?limit=&offset=&exclude=` replies `{ total, candidates: { fileA: FileSummary, fileB: FileSummary, distance }[] }`. It lists pending pairs by distance, then ids. `limit` defaults to 50 and has a maximum of 200. `exclude` is a list such as `1-2,3-4` (at most 500 pairs). The list and `total` leave these pairs out. A merge moves the candidates of the folded-in file to the survivor with a new distance, and a rejected pair moves with it.
- `POST /similar-candidates/:fileA/:fileB/merge` merges a pending pair (the ids can be in any order). Optional body `{ coverLocationId }`. `200 { fileId }`. `400` when the cover is not a location of the pair. `404` when no pending row exists.
- A merge reply also has `undoId`. `POST /similar-candidates/undo/:undoId` restores the files, their data, locations, covers, and candidate rows from before the merge. `200 { fileId }` (the kept file). `404` when the server no longer holds the snapshot (it keeps the last 100 in memory and loses them on restart). The undo drops changes made to the kept file after the merge.
- `POST /similar-candidates/:fileA/:fileB/unreject` sets a rejected pair back to pending. `204`. `404` when the pair is not rejected.
- `POST /similar-candidates/:fileA/:fileB/reject` rejects a pending pair. `204`. `404` when no pending row exists. The job does not add a rejected pair again.

## Not done yet

- `group_by` in queries (returns `400`).
- Library member management routes.
