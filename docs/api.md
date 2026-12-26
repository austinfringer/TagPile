# HTTP API

The reference for every route of the TagPile server. The routers are in `server/src/routes/`, and `server/src/app.ts` mounts them. The client wrappers are in `client/src/lib/api.ts`.

For the query language of `q`, `query`, and the `query` of a selection, see [search.md](search.md). For the tag data model, see [tags.md](tags.md).

## Conventions

### Base path and bodies

- Every route is under `/api`. A request to an unknown `/api` path gets `404 { error: 'Not found' }`.
- Request and reply bodies are JSON. The JSON body limit is 100 kB. `POST /api/libraries/:libraryId/tag-import` is the only exception: its limit is 50 MB, and the route parses the body after the auth and capability checks. A larger or malformed body goes to the app error handler, which at present answers `500`.
- Ids in a path are positive integers. User, invitation, job, automation, and undo ids are UUID strings.

### Authentication

| Cookie         | Holds                                                                          |
| -------------- | ------------------------------------------------------------------------------ |
| `jwt`          | An HS256 JWT with `userId`. It expires after 15 minutes.                       |
| `refreshToken` | A random token. It expires 7 days after it is issued. The server keeps a hash. |

- Both cookies are `HttpOnly` and `SameSite=Strict`. They are `Secure` when `COOKIE_SECURE` is on (the default with TLS).
- Every route that is not public needs a valid `jwt`. Without it the reply is `401 { error: 'Invalid JWT' }`. A JWT is also invalid when its user is gone, or when it was issued before the user row last changed (for example a password change).
- On a `401`, the client calls `POST /api/auth/refresh` and tries again. Each refresh rotates the refresh token, so the 7 days start again. A rotated token that comes back more than 30 seconds later revokes every session of that user.
- The public routes are `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /health`, and `POST /invitation/redeem`.

### Errors

The error body is `{ error, ...extra }`. Some routes add fields, for example `opIndex`, `fileId`, or `tagId`.

`sendError` (`server/src/routes/util.ts`) maps the errors of the database layer:

| Error                                                | Status |
| ---------------------------------------------------- | ------ |
| `ValidationError`, `SearchSyntaxError`               | `400`  |
| `NotFoundError`                                      | `404`  |
| `ConflictError`, a SQLite `UNIQUE constraint failed` | `409`  |
| Any other error                                      | `500`  |

Routes also use `401` (no session, or a bad username or password), `403` (no admin flag, or a missing capability), `415` (content that a browser cannot show), and `429` with `Retry-After` (rate limit).

### Admins, roles, and capabilities

- A global admin has `users.is_admin`. An admin-only route answers `403 { error: 'Forbidden' }` to other users.
- A library member has one role in that library. Each role gives a set of capabilities:

| Role     | `can_read` | `can_create_tag` | `can_tag_files` | `can_manage_library` |
| -------- | ---------- | ---------------- | --------------- | -------------------- |
| `owner`  | yes        | yes              | yes             | yes                  |
| `editor` | yes        | yes              | yes             | no                   |
| `viewer` | yes        | no               | no              | no                   |

- Under `/api/libraries/:libraryId`, the `libraryScope` middleware (`server/src/routes/libraryScope.ts`) finds the library and the role of the caller. A caller who is not a member gets `404 { error: 'Library not found' }`, the same as for a library that does not exist. A caller whose role does not have the capability of the route gets `403`.
- A file id or tag id that is not a file or tag of the library gets `404`.
- The global file, location, and preview routes show only data of the libraries where the caller has `can_read`. Any other id gets `404`, the same as an unknown id.

## Authentication and account

| Method | Path                 | Body                               | Reply                                                                                                                                                                                     |
| ------ | -------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/auth/login`        | `{ username, password }`           | `200` and the two cookies. `401` for a bad username or password. `429` after 10 failures for one username, or 50 failures from one IP address, in 15 minutes.                             |
| POST   | `/auth/refresh`      | none                               | `200` and new cookies. `401` when the refresh token is missing, unknown, revoked, or expired.                                                                                             |
| POST   | `/auth/logout`       | none                               | `204`. Revokes the refresh token and clears the cookies.                                                                                                                                  |
| GET    | `/auth/me`           |                                    | `{ user: { id, username, isAdmin } }`                                                                                                                                                     |
| POST   | `/auth/password`     | `{ currentPassword, newPassword }` | `204`. Revokes every session of the caller and sets new cookies for this client. `403` for a wrong current password. `400` for a bad new password. `429` after 10 failures in 15 minutes. |
| GET    | `/health`            |                                    | `{ status: 'ok' }`. With a valid `jwt`, also `version` and `uptime` (seconds).                                                                                                            |
| POST   | `/invitation/redeem` | `{ username, password, code }`     | `200 { message }`. Creates the user and gives the roles of the invitation. It does not start a session.                                                                                   |

- A password has at least 8 characters and at most 72 UTF-8 bytes. `server/src/validation.ts` and `passwordProblem` in `client/src/lib/api.ts` must agree.
- A username has only letters, digits, and `_`.
- `POST /invitation/redeem` answers `400` for bad input, `401` for a code that is unknown, used, expired, or revoked, `409` for a username that exists, and `429` after 10 code failures from one IP address in 15 minutes.
- The rate limits are in memory. A restart clears them.

## Admin: invitations, users, and LLM settings

All routes in this section are admin-only.

| Method | Path                      | Body                                             | Reply                                                                                       |
| ------ | ------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| GET    | `/invitations`            |                                                  | `{ invitations: InvitationDetails[] }`, newest first.                                       |
| POST   | `/invitations`            | `{ isAdmin?, expiresInSeconds?, libraryRoles? }` | `201 { code, invitation }`. Only this reply shows the code.                                 |
| POST   | `/invitations/:id/revoke` |                                                  | `200 { invitation }`. `404` for an unknown id. `409` for a used invitation.                 |
| DELETE | `/invitations/:id`        |                                                  | The same as `POST /invitations/:id/revoke`. The row stays.                                  |
| GET    | `/users`                  |                                                  | `{ users: [{ id, username, isAdmin, createdAt }] }`, by username.                           |
| DELETE | `/users/:id`              |                                                  | `204`. `409` when the id is the caller. `404` for an unknown id.                            |
| GET    | `/settings/llm`           |                                                  | `{ settings: LlmSettingsView }`                                                             |
| PUT    | `/settings/llm`           | `LlmSettingsInput`                               | `200 { settings: LlmSettingsView }`                                                         |
| POST   | `/settings/llm/test`      |                                                  | Always `200`: `{ ok: true, models }` or `{ ok: false, error }`. It uses the saved settings. |

- `expiresInSeconds` defaults to 86,400 (24 hours). The maximum is 2,592,000 (30 days).
- `libraryRoles` is `[{ libraryId, role }]`, with `role` one of `owner`, `editor`, `viewer`. A library id can occur one time only. An unknown library gets `404`.
- `InvitationDetails` = `{ id, createdAt, updatedAt, expiresAt, revoked, used, status, isAdmin, issuerId, issuerUsername, claimantId, claimantUsername, libraryRoles: [{ libraryId, libraryName, role }] }`. `status` is `pending`, `used`, `revoked`, or `expired`.
- When an admin removes a user, the sessions and library memberships of the user go too. Invitations and jobs keep their rows, with a null user reference.
- `LlmSettingsView` = `{ baseUrl, model, hasApiKey, timeoutSeconds, maxConcurrentRequests, decisionBaseUrl, decisionModel, applyThreshold, uncertainThreshold }`. The API key is write-only.
- `LlmSettingsInput` needs `baseUrl` and `model` as strings. An empty `baseUrl` clears the endpoint. An omitted `apiKey` keeps the stored key, and `''` clears it. An omitted `timeoutSeconds` (1 to 600) or `maxConcurrentRequests` (1 to 50) goes back to its default. An omitted decision field keeps its stored value. `applyThreshold` and `uncertainThreshold` are 0 to 1, and `uncertainThreshold` must not be above `applyThreshold`. A URL must use `http` or `https`.

## Jobs

| Method | Path         | Body                   | Reply                                                                                |
| ------ | ------------ | ---------------------- | ------------------------------------------------------------------------------------ |
| GET    | `/llm/tools` |                        | `{ tools }`: the default tool definitions of the `llm` job, for the job form.        |
| POST   | `/jobs`      | `{ jobType, options }` | `201 { id }`. `400` for bad options. `403` or `404` from the start rule (see below). |
| GET    | `/jobs`      |                        | `{ jobs: JobSummary[] }`: the jobs that the caller can see.                          |
| GET    | `/jobs/:id`  |                        | `{ job: JobSummary }`. `404` when the caller cannot see the job.                     |
| PUT    | `/jobs/:id`  |                        | `204`. Halts the job. Needs manage access.                                           |
| DELETE | `/jobs/:id`  |                        | `204`. Deletes the job. Needs manage access.                                         |
| DELETE | `/jobs`      |                        | `204`. Deletes every job that the caller manages.                                    |

- `options` holds `libraryId`, an optional `selection`, and the fields of the job type. The job modules in `server/src/JobModules/` check them.
- Start rule (`server/src/routes/jobPermissions.ts`): only an admin starts `llm` and `decision` by `POST /jobs` (`ADMIN_ONLY_DIRECT_START`). Then `checkJobStart` applies: a library job needs its capabilities in its library (`LIBRARY_JOBS`), and a caller who is not a member gets `404`. Any other job type is admin-only.

| Job type         | Capabilities                                                                          | Selection                       |
| ---------------- | ------------------------------------------------------------------------------------- | ------------------------------- |
| `library-scan`   | `can_manage_library`                                                                  | disk, directories only          |
| `json-import`    | `can_tag_files`, and `can_create_tag` when an option or a path sets `createIfMissing` | database, directories and files |
| `llm`            | `can_tag_files`                                                                       | database, directories and files |
| `decision`       | `can_tag_files`                                                                       | database, directories and files |
| `similar-images` | `can_tag_files`                                                                       | database, directories and files |

- Only a job that reads the database accepts a `query` in its selection.
- Access: an admin and the user who started a job manage it. A member of the job's library sees it, and a member with `can_manage_library` also manages it. Other users do not see it.
- `JobSummary` = `{ id, type, status, userId, createdAt, updatedAt, startedAt, completedAt, error, options, statusData, canManage, automationId, automationName }`. `status` is `queued`, `running`, `complete`, `error`, or `halted`. `statusData` holds the counters of the job.

## Automations

An automation is a saved job: a job type, its options, and an optional saved selection, in one library.

| Method | Path                   | Body                                                             | Reply                                                             |
| ------ | ---------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| GET    | `/automations`         |                                                                  | `{ automations: AutomationSummary[] }`                            |
| GET    | `/automations/:id`     |                                                                  | `{ automation: AutomationSummary }`                               |
| POST   | `/automations`         | `{ libraryId, name, visibility, jobType, options?, selection? }` | `201 { automation }`. Admin only.                                 |
| PUT    | `/automations/:id`     | `{ name, visibility, jobType, options?, selection? }`            | `200 { automation }`. Admin only. `400` when `libraryId` changes. |
| DELETE | `/automations/:id`     |                                                                  | `204`. Admin only.                                                |
| POST   | `/automations/:id/run` | `{ fileIds?, directories?, query? }`                             | `201 { id }`: the id of the new job.                              |

- Query parameters of the list: `libraryId`, `acceptsFiles=1` (only automations whose job accepts files), and `acceptsSelection=1` (only automations whose job accepts files or directories).
- `visibility` is `private` (the creator), `admins`, `owners` (`can_manage_library`), `editors` (`can_tag_files`), or `members`. An admin sees every automation, but only in the libraries where the admin is a member. A hidden automation gets `404`.
- `name` has 1 to 100 characters and is unique in the library (`409`).
- A saved `selection` is `{ directories?, ignorePaths? }`. It cannot hold files.
- `options` cannot set `libraryId`, `selection`, `subpath`, or `ignorePaths`. The server removes them.
- A run uses `fileIds` and `directories` from the body when the body has one of them, else the saved directories. A run with neither gets `400`. The saved `ignorePaths` always apply. `query` filters the files in the directories. A job that reads the disk rejects it.
- A run goes through `checkJobStart` with the capabilities of the job type. `ADMIN_ONLY_DIRECT_START` does not apply, so `visibility` decides who can run an `llm` or `decision` automation.
- `AutomationSummary` = `{ id, libraryId, name, jobType, options, selection, visibility, createdBy, createdAt, updatedAt, acceptsFiles, acceptsDirectories, acceptsQuery, canEdit }`. `acceptsQuery` is true for every job with `source: 'database'` that takes directories (`json-import`, `llm`, `decision`, `similar-images`). `canEdit` is true for admins.

## Libraries

| Method | Path             | Permission                                                 | Body                   | Reply                                                    |
| ------ | ---------------- | ---------------------------------------------------------- | ---------------------- | -------------------------------------------------------- |
| GET    | `/libraries`     | any user                                                   |                        | `{ libraries: Library[] }`: the libraries of the caller. |
| POST   | `/libraries`     | admin                                                      | `{ name, rootPath }`   | `201 { library }`. The caller becomes the owner.         |
| GET    | `/libraries/:id` | member                                                     |                        | `{ library }`                                            |
| PUT    | `/libraries/:id` | `can_manage_library`; a `rootPath` change also needs admin | `{ name?, rootPath? }` | `200 { library }`                                        |
| DELETE | `/libraries/:id` | `can_manage_library`                                       |                        | `204`                                                    |

- `Library` = `{ library_id, name, root_path, created_at, updated_at, role, permissions: { canRead, canCreateTag, canTagFiles, canManageLibrary } }`. `root_path` is `null` unless the caller is an admin or has `can_manage_library`.
- `rootPath` must be the absolute path of an existing directory. With symbolic links resolved, it must be inside one of the `LIBRARY_ROOTS` and must not overlap the database directory. Else the reply is `400` with one fixed message. A root that overlaps another library, or a name or root that exists, gets `409`.
- There are no routes to change library membership after an invitation.

## Global files and content

| Method | Path                             | Reply                                                                                                                        |
| ------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/files/:id`                     | `{ file: { file_id, library_id, cover_location_id, locations, tags } }`, for one file of a library that the caller can read. |
| GET    | `/files/:id/content`             | The bytes of the shown location of the file: the cover if present, else the first present location by path.                  |
| GET    | `/locations/:locationId/content` | The bytes of one location.                                                                                                   |

- In `GET /files/:id`, `locations` are the location rows with `library_name`, and `tags` are `{ tag_id, library_id, name, color }` with the resolved color. The library route `GET /libraries/:libraryId/files/:fileId` gives more detail.
- Content: a web-ready type (the common image, video, and audio types) goes out as it is, with `Range` support. Another image converts to PNG with sharp. Other content gets `415`.
- Content headers: `ETag: "<content hash>"`, `Cache-Control: private, no-cache`, a sandbox `Content-Security-Policy`, and `X-Content-Type-Options: nosniff`. A matching `If-None-Match` gets `304`. A file id does not name fixed bytes, because the cover can change.
- The server reads only present locations that are regular files. It resolves symbolic links, and the real path must stay inside the real library root.

## Previews

| Method | Path                              | Reply                                                                                        |
| ------ | --------------------------------- | -------------------------------------------------------------------------------------------- |
| GET    | `/previews/:id`                   | The thumbnail of the shown location of the file. `204` when there is none.                   |
| GET    | `/previews/locations/:locationId` | The thumbnail of the content of one location. `204` when there is none.                      |
| GET    | `/previews/:id/assets/:name`      | A named asset of the preview (for example the `strip` of a video). `404` when there is none. |
| POST   | `/previews`                       | Body `{ ids }` (1 to 500 file ids). Reply `{ previews, pending, notFound }`.                 |

- `POST /previews` does not wait. It returns the cached previews, queues the others, and lists their ids in `pending`. The client asks again for those ids. A file with no preview is in no list.
- Each entry of `previews` is `{ fileId, kind, mime, data, assets }`. `data` is the thumbnail in base64. `assets` maps a name to `{ url, mime, info }`.
- An asset URL has `?v=<first 12 characters of the content hash>`, and the asset reply has `Cache-Control: private, max-age=86400`. The route ignores `v`.

## Library routes

All routes in the sections that follow are under `/api/libraries/:libraryId`.

### Search and autocomplete (`can_read`)

| Method | Path                                    | Reply                                                                                                                                                                                                                                                                                                                                                   |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/files?q=&limit=&offset=&count=&sets=` | `{ total, files: FileSummary[] }`. `limit` defaults to 100 and is clamped to 500. `count=0` skips the count of all matches and gives `total: null`. Use it for the pages after the first page of a search. `sets=1` adds `entries` (see [Sets](#sets)).                                                                                                 |
| GET    | `/autocomplete?q=&limit=`               | `{ from, to, completions: [{ text, kind, tagId?, fileCount?, parent?, primary?, color? }] }`. `limit` defaults to 10, max 50. Only the last token at the end of `q` is completed. Replace `q.slice(from, to)` with `text`. `primary` is the tag's primary alias when the match came through a secondary alias. `color` is set when the tag has a color. |

- A bad query gets `400`. `group_by:` parses, and then gets `400`.
- `kind` is `tag`, `metadata`, `command`, `keyword`, `valueKind`, or `directory`.
- `FileSummary` = `{ fileId, name, path, type, extension, size, missing, locationCount, variantCount, coverLocationId }`. `path` and `name` come from the shown location. `missing` is true when every location of the file is missing. `variantCount` is the number of distinct content hashes. `coverLocationId` is the shown location.

### Files

| Method | Path                                | Capability      | Reply                                                                                                                                                                                                                                       |
| ------ | ----------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/files/:fileId`                    | `can_read`      | `{ file, locations, instances, tags }`. Each location is `{ locationId, path, missing, extension, type, createdAt, modifiedAt, contentHash, size, width, height, isCover }`. Exactly one location has `isCover: true` (the shown location). |
| POST   | `/files/query`                      | `can_read`      | Body `{ ids (1–500), include?: ['locations', 'instances'] }`. Reply `{ files, notFound, tags? }` (`tags` when `include` has `'instances'`).                                                                                                 |
| PUT    | `/files/:fileId/cover`              | `can_tag_files` | Body `{ locationId }`. Sets the shown location. `204`. `400` when the location is not a location of the file.                                                                                                                               |
| PUT    | `/files/:fileId/tags/:tagId`        | `can_tag_files` | `204`. Idempotent. The component tags come along.                                                                                                                                                                                           |
| DELETE | `/files/:fileId/tags/:tagId`        | `can_tag_files` | `204`                                                                                                                                                                                                                                       |
| POST   | `/files/:fileId/tags/:tagId/values` | `can_tag_files` | Body `{ kind: 'text', text }`, `{ kind: 'number', number }`, `{ kind: 'tag', refTagId }`, or `{ kind: 'anchor', anchor: { tStart?, tEnd?, rx?, ry?, rw?, rh? } }`. Reply `201 { value }`. The tag must already be on the file.              |
| PATCH  | `/files/:fileId/values/:valueId`    | `can_tag_files` | Body `{ kind, ... }`. `kind` must be the kind of the value. Reply `200 { value }`.                                                                                                                                                          |
| DELETE | `/files/:fileId/values/:valueId`    | `can_tag_files` | `204`                                                                                                                                                                                                                                       |
| POST   | `/files/batch`                      | `can_tag_files` | Body `{ fileIds (1–500), ops (1–50) }`. Reply `{ files: FileSummary[] }`.                                                                                                                                                                   |

- Each instance in `GET /files/:fileId` and in `POST /files/query` has `exemplar`: `'positive'` or `'negative'` when the file is an exemplar of that tag, else `null`.
- Batch ops: `{ op: 'tag', tagId }`, `{ op: 'untag', tagId }`, `{ op: 'addValue', tagId, value }` (applies the tag first), and `{ op: 'clearValues', tagId }`. The server checks every id and op first, then runs all ops in one transaction. One failure rolls back everything, and the error body names `opIndex` and `fileId`.

### Selections

A selection is `{ fileIds?: number[], directories?: string[], query?: string }`. A directory is an API folder path (`''` is the library root). `query` filters the files in `directories` only, not `fileIds`. The server reads the scanned locations (not the disk), skips missing locations, and counts each file one time.

| Method | Path                 | Capability      | Request and reply                                                                                                                                                                                                                                                                                                                   |
| ------ | -------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/selection/resolve` | `can_read`      | Body `{ selection, limit }` (`limit` 0 to 5000). Reply `{ total, files: FileSummary[] }`. `files` holds the first `limit` files. `limit: 0` counts only.                                                                                                                                                                            |
| POST   | `/selection/batch`   | `can_tag_files` | Body `{ selection, ops }`. Only `tag`, `untag`, and `addValue` ops (max 50). `addValue` applies the tag, then adds the value only when the file does not have an equal text, number, or tag value. Every tag must be a tag of the library. One transaction. Reply `{ fileCount }`. Bad input gets `400`; an unknown tag gets `404`. |
| POST   | `/tag-counts`        | `can_read`      | Body `{ query }` or `{ selection }`. Counts the tags on the files that match a search query (all pages), or on the files of a selection (at most 100,000). Reply `{ counts: { [tagId]: number }, truncated, total? }`. Direct instances only.                                                                                       |

### Folders

The folder view comes from the paths of the locations (`server/src/db/folder_operations.ts`). There is no folder table. A folder exists when at least one location, missing or not, is below it. The root always exists.

A folder path is relative to the library root. It uses `/` between segments and has no leading or trailing `/`. `''` is the root. The server reads `\` as `/` and removes repeated, leading, and trailing `/`. It rejects `.` and `..` segments and drive letters with `400`. Replies give paths in this form.

Each location is one entry. A file with 2 locations in a folder shows 2 times and counts 2 times. Missing locations show and count. The search query `q` filters the locations below the folder by their file, recursively.

| Method | Path                                     | Capability      | Reply                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ---------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/folders?path=&q=&limit=&offset=&sets=` | `can_read`      | `{ path, total, entries: FolderEntry[] }`. Directories come first, then the direct files. Each group is ordered by the `sort:` commands of `q` (a directory sorts by the total size, latest `modified_at`, or earliest `created_at` of the files below it), then by name. `total` counts both. `sets=1` adds set entries (see [Sets](#sets)). `limit` defaults to 100 and is clamped to 500. |
| GET    | `/folders/info?path=&q=`                 | `can_read`      | `{ folder: FolderInfo }`                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | `/folders/complete?path=&prefix=&limit=` | `can_read`      | `{ directories: string[] }`: the names of the subfolders that start with `prefix` (case-insensitive). It ignores `q`. `limit` defaults to 10, max 50. An unknown folder gives an empty list.                                                                                                                                                                                                 |
| PUT    | `/folders/previews`                      | `can_tag_files` | Body `{ path, fileIds (1–500) }`. Replaces the pinned preview files of the folder. Each id must be a file of the library, else `404 { error: 'File not found', fileId }`. `204`.                                                                                                                                                                                                             |
| DELETE | `/folders/previews?path=`                | `can_tag_files` | `204`. Removes the pins. It does not check that the folder exists.                                                                                                                                                                                                                                                                                                                           |

An unknown folder gets `404 { error: 'Folder not found' }` (except for `complete` and `DELETE /folders/previews`). Bad query syntax gets `400`.

`FolderEntry` is one of:

- `{ kind: 'directory', path, name, fileCount, missingCount, previewFileIds, pinned }`. `fileCount` and `missingCount` are recursive.
- `{ kind: 'file', locationId, path, name, missing, file: FileSummary, variantCount }`. `variantCount` is the number of distinct content hashes of the file of this location. `missing` is the state of this location. `file.path`, `file.name`, and `file.missing` also come from this location.

`FolderInfo` = `{ path, name, fileCount, directFileCount, directoryCount, missingCount, totalSize, earliestCreated, latestModified, pinnedFileIds, previewFileIds }`. `totalSize` adds the file size one time for each location. `earliestCreated` and `latestModified` are epoch milliseconds or `null`.

Preview files: when a folder has pins, `previewFileIds` holds all of them (in pin order) and `pinned` is `true`. The query does not filter pins. Without pins, `previewFileIds` holds up to 4 present direct files of the folder that match `q`, by path, each with an extension that the preview service can make a preview for.

### File groups and similar images

A merged file is one file with several locations. Each file id in a request must be a file of the library, else the reply is `404 { error: 'File not found' }`. Writes need `can_tag_files`. The candidate list needs `can_read`.

| Method | Path                                          | Body                                                                  | Reply                                                                                       |
| ------ | --------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/merges`                                     | `{ fileIds, coverLocationId? }` or `{ fileIds, survivor: 'largest' }` | `200 { fileId }`: the file that stays.                                                      |
| POST   | `/locations/:locationId/detach`               |                                                                       | `200 { fileId }`: the new file.                                                             |
| GET    | `/similar-candidates?limit=&offset=&exclude=` |                                                                       | `{ total, candidates: [{ fileA: FileSummary, fileB: FileSummary, distance }] }`             |
| POST   | `/similar-candidates/:fileA/:fileB/merge`     | `{ coverLocationId? }`                                                | `200 { fileId, undoId }`. `404` when no pending row exists.                                 |
| POST   | `/similar-candidates/:fileA/:fileB/reject`    |                                                                       | `204`. `404` when no pending row exists.                                                    |
| POST   | `/similar-candidates/:fileA/:fileB/unreject`  |                                                                       | `204`. `404` when the pair is not rejected.                                                 |
| POST   | `/similar-candidates/undo/:undoId`            |                                                                       | `200 { fileId }`: the file that stayed. `404` when the server no longer holds the snapshot. |

- `POST /merges`: `fileIds` holds 2 to 50 distinct positive integers. `coverLocationId` and `survivor` together get `400`.
  - With `coverLocationId`, the file of that location stays, and the location becomes its cover. `400` when it is not a location of the files.
  - With `survivor: 'largest'`, the file whose shown location is the largest stays, and it keeps its cover. On a tie, the lowest id stays.
  - With neither, the file with the most tags stays. On a tie, the lowest id stays.
  - The other files give their tags, values, exemplars, and locations to the file that stays, and then the server deletes them. Their candidate rows move to the file that stays, with a new distance. A rejected row beats a pending row.
- Detach: moves the locations with the same content hash as the location to a new file with a copy of the tags, and records the pair as rejected. `400` when the file has one content hash only. `404` when the location is not in the library.
- Candidates: pending pairs, by distance, then by ids. `limit` defaults to 50, max 200. `exclude` is a list such as `1-2,3-4` (at most 500 pairs). The list and `total` leave these pairs out. The two ids in a pair path can be in any order.
- Only the merge of a candidate pair gives an `undoId`. The undo restores the files, their data, locations, covers, and candidate rows from before the merge. It drops changes made to the kept file after the merge. The server keeps the last 100 snapshots in memory and loses them on restart.
- The `similar-images` job does not add a rejected pair again.

### Sets

A set links files of one library that are variants of one original.

| Method | Path                   | Capability      | Body and reply                                                            |
| ------ | ---------------------- | --------------- | ------------------------------------------------------------------------- |
| POST   | `/sets`                | `can_tag_files` | Body `{ fileIds (2–500 different files), name? }`. Reply `201 { setId }`. |
| GET    | `/sets/:setId`         | `can_read`      | `{ setId, name, files: FileSummary[] }`                                   |
| PATCH  | `/sets/:setId`         | `can_tag_files` | Body `{ name }`. `204`.                                                   |
| DELETE | `/sets/:setId`         | `can_tag_files` | `204`. The files stay.                                                    |
| POST   | `/sets/:setId/members` | `can_tag_files` | Body `{ fileIds }`. `204`.                                                |
| DELETE | `/sets/:setId/members` | `can_tag_files` | Body `{ fileIds }`. `204`. A set with no file left is deleted.            |
| GET    | `/files/:fileId/sets`  | `can_read`      | `{ sets: { setId, name, fileIds }[] }`                                    |

- A set has at most 500 files, and a name has at most 200 characters. A file that is not in the library gets `400`. An unknown set gets `404`.
- `GET /files?sets=1` also gives `entries`: `{ kind: 'file', file }` or `{ kind: 'set', setId, name, files }`. `total`, `limit`, and `offset` then count entries. A set entry needs two or more matching files. When the library has a set, `count=0` has no effect.
- `GET /folders?sets=1` can give `{ kind: 'set', setId, name, path: 'set:<setId>', members }`, where `members` are file entries. A set entry needs two or more matching files of the set in the folder, and it also holds the other matching files of the set. A file with several locations in the folder shows one time when the library has sets or such a file.

### Tags

Reads need `can_read`. Writes need `can_create_tag`.

| Method | Path                                   | Reply                                                                                                                                                                                                                                                                                                                         |
| ------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/tags?q=&limit=&offset=`              | `{ total, tags: [{ tagId, name, color, colorInherited?, isCategory, fileCount, parentName, matchedAlias? }] }`. `q` is an alias prefix. Order: shortest matching alias first (with `q`), then `fileCount` descending. `matchedAlias` is the matched alias when it is not the primary alias. `limit` defaults to 100, max 500. |
| POST   | `/tags`                                | Body `{ alias, color?, isCategory?, parentId?, wikiText? }`. Reply `201 { tag: TagDetail }`.                                                                                                                                                                                                                                  |
| GET    | `/tags/:tagId`                         | `{ tag: TagDetail }`                                                                                                                                                                                                                                                                                                          |
| PATCH  | `/tags/:tagId`                         | Body `{ color?, isCategory?, wikiText? }`. Reply `{ tag: TagDetail }`. A `wikiText` change adds a relationship to each tag that a `[[link]]` names, and removes the bare relationship of a link that left the text.                                                                                                           |
| DELETE | `/tags/:tagId`                         | `204`. `409` when its children would become roots that clash.                                                                                                                                                                                                                                                                 |
| POST   | `/tags/:tagId/aliases`                 | Body `{ text }`. Reply `201 { tag: TagDetail }`.                                                                                                                                                                                                                                                                              |
| PATCH  | `/tags/:tagId/aliases/:aliasId`        | Body `{ text?, primary?, shorthand? }`. Reply `{ tag: TagDetail }`. See the alias flags below.                                                                                                                                                                                                                                |
| DELETE | `/tags/:tagId/aliases/:aliasId`        | `204`. `409` for the last alias.                                                                                                                                                                                                                                                                                              |
| PUT    | `/tags/:tagId/parents/:parentId`       | Body `{ primary? }`. `204`. `409` on a cycle or sibling clash. An existing parent changes only when the body has `primary`.                                                                                                                                                                                                   |
| DELETE | `/tags/:tagId/parents/:parentId`       | `204`. `404` when it is not a parent.                                                                                                                                                                                                                                                                                         |
| PUT    | `/tags/:tagId/components/:componentId` | Body `{ recursive?, attributed? }`. `204`. Adds or updates.                                                                                                                                                                                                                                                                   |
| DELETE | `/tags/:tagId/components/:componentId` | `204`. `404` when it is not a component.                                                                                                                                                                                                                                                                                      |
| PUT    | `/tags/:tagId/tags/:refTagId`          | `204`. Applies `refTagId` to the tag.                                                                                                                                                                                                                                                                                         |
| DELETE | `/tags/:tagId/tags/:refTagId`          | `204`                                                                                                                                                                                                                                                                                                                         |
| POST   | `/tags/:tagId/tags/:refTagId/values`   | Body `{ kind: 'text', text }`, `{ kind: 'number', number }`, or `{ kind: 'tag', refTagId }`. Reply `201 { value }`.                                                                                                                                                                                                           |
| PATCH  | `/tags/:tagId/values/:valueId`         | Body `{ kind, ... }`. `kind` must be the kind of the value. Besides the three kinds above, the body can be `{ kind: 'parent', primary }` or `{ kind: 'component', recursive, attributed }`. Reply `200 { value }`.                                                                                                            |
| DELETE | `/tags/:tagId/values/:valueId`         | `204`                                                                                                                                                                                                                                                                                                                         |
| GET    | `/tag-graph`                           | `{ tags, edges }`. See below.                                                                                                                                                                                                                                                                                                 |
| GET    | `/tag-export`                          | The tag export, as a JSON download. See [tag-export.md](tag-export.md).                                                                                                                                                                                                                                                       |
| POST   | `/tag-import`                          | Body: a tag export (at most 50 MB). Reply `{ tagsCreated, tagsMatched, aliasesAdded, relationshipsAdded, valuesAdded }`. See [tag-export.md](tag-export.md).                                                                                                                                                                  |

- `TagDetail` = `{ tag, effectiveColor, aliases, instances, parents, ancestors, children, descendants, tags }`. `tag.color` is the own color of the tag (`null` inherits). `effectiveColor` and every other `color` in a reply is the resolved color. Tag lists and the tag graph also give `colorInherited: true` for a tag with no own color. For the color rule, see [tags.md](tags.md#tags-and-aliases).
- Alias text: the empty text and `*` get `400`. A clash among siblings gets `409`. For the rule, see [tags.md](tags.md#parents-and-names).
- Alias flags: `primary: true` moves the primary flag to this alias. `shorthand: true` moves the shorthand flag to this alias, and `shorthand: false` clears it. `primary: false` is valid only with `shorthand: true`: it moves the primary flag to the oldest other alias.
- `GET /tag-graph` is for the tag browser and the Manage tags page. `tags` holds every tag of the library, ordered by name: `{ tagId, name, color, colorInherited?, isCategory, fileCount, parentName, aliases }`. `edges` holds every tag-tag relationship: `{ subjectTagId, tagId, parent, primary, component, valueCount }`. `valueCount` counts the values that are not `parent` or `component`.

### Exemplars

An exemplar marks a file as an example (`positive`) or a non-example (`negative`) of a tag. Reads need `can_read`. Writes need `can_create_tag`.

| Method | Path                             | Body                         | Reply                                                                                          |
| ------ | -------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| GET    | `/tags/:tagId/exemplars`         |                              | `{ exemplars: Exemplar[] }`, `positive` first, then by `position`.                             |
| PUT    | `/tags/:tagId/exemplars/:fileId` | `{ polarity, description? }` | `201 { exemplar }` when new, else `200 { exemplar }`.                                          |
| DELETE | `/tags/:tagId/exemplars/:fileId` |                              | `204`. `404` when the file is not an exemplar of the tag.                                      |
| PUT    | `/tags/:tagId/exemplar-order`    | `{ polarity, fileIds }`      | `204`. Sets the order of the listed ids (at most 500). Other ids of the gallery go after them. |

- `Exemplar` = `{ fileId, polarity, description, position, createdAt, updatedAt, file: FileSummary }`.
- The `PUT` creates or updates. It changes the polarity of an existing row. An omitted `description` keeps the stored text. `description` has at most 10,000 characters. The file must be a file of the library (`404` otherwise).

## Not done yet

- `group_by:` in queries. The parser reads it, and the server answers `400`.
- Routes to change the library membership of a user after the invitation.
