# AGENTS.md

Guidance for AI agents and contributors working in this repo. User-facing setup and configuration are in `README.md`; the query language and tag model are in `docs/tags.md`; the library API is in `docs/TagSearchAPI.md`.

## Reporting and writing conventions

Use Orwell's rules and ASD-STE100 Simplified Technical English (STE) as practical filters for clear, direct, and honest prose. Use STE by default for technical, instructional, business, and product prose. Apply the rules to both drafting and revision, but do not erase deliberate voice, character, rhythm, humor, or genre when the user clearly wants them.

STE has writing rules and a controlled dictionary. Use an approved word with its approved meaning when the dictionary is available. Do not claim strict STE conformance without checking the current ASD-STE100 issue and dictionary.

Orwell's rules ("Politics and the English Language"):

- Never use a metaphor, simile, or other figure of speech which you are used to seeing in print.
- Never use a long word where a short one will do.
- If it is possible to cut a word out, always cut it out.
- Never use the passive where you can use the active.
- Never use a foreign phrase, a scientific word, or a jargon word if you can think of an everyday English equivalent.
- Break any of these rules sooner than say anything outright barbarous.

ASD-STE100 baseline for technical and instructional prose:

- Use short sentences. Put one main action or statement in each sentence.
- Use a clear subject and an active verb. Name the actor when the actor matters.
- Use the same term for the same thing. Do not change a term only to avoid repetition.
- Use familiar words with one precise meaning. Avoid idioms, slang, figurative language, and vague verbs.
- Use a specific technical term when it is necessary for accuracy. Define it or link to its definition.
- Keep noun groups short. Use prepositions to show relationships between terms.
- Write procedures as direct instructions. State the condition, action, and expected result.
- Use positive instructions when they are clear. State what the reader must do.
- Use consistent American English spelling unless the user's style guide requires another variety.
- Preserve code, commands, identifiers, product names, legal text, and required quotations. Do not simplify them silently.

When strict STE is not possible, keep the text clear and mark the terms or passages that need a domain-specific exception.

## Stack

- npm workspaces monorepo: `client/` (Vite 8, Svelte 5 runes, SASS, TS), `server/` (Express 5, better-sqlite3, TS), and `e2e/` (Playwright).
- Node 24 LTS via nvm (`.nvmrc`). Run `source ~/.nvm/nvm.sh && nvm use` before npm commands if the shell's node is older.
- TypeScript 6 with `verbatimModuleSyntax` + `erasableSyntaxOnly`. Server source imports use explicit `.ts` extensions (rewritten to `.js` on build).

## Verification (run before finishing any change)

```sh
npm run ci           # format:check + lint + typecheck + test + build
```

Auto-fix with `npm run format` and `npm run lint:fix`.

## Testing conventions

- Vitest in both workspaces. Test files live next to the code as `*.test.ts`.
- Server: use `createTestApp()` / `createTestDb()` from `server/src/test/helpers.ts` (in-memory SQLite, migrations applied). Seed files with `seedFile`, `seedLocation`, and `seedOrphanFile` from the same module, not with raw SQL. HTTP tests use `supertest` against the Express app, no real port.
- Client: unit-test logic in `.ts` modules; component tests use `@testing-library/svelte` with jsdom. They must call `cleanup()` in `afterEach` (vitest globals are off). `resolve.conditions: ['browser']` in `vite.config.ts` is required for Svelte 5 component tests.
- E2E: `e2e/tests/*.spec.ts`, run with `npm run test:e2e`. It builds, starts the production server against a temp SQLite file, and `e2e/global-setup.ts` seeds `TEST_USER` (there is no public signup). Not part of `npm run ci`. Run `npx playwright install chromium` in `e2e/` once.
- Manual testing: `npm run dev` does **not** exercise production behavior (the page auth gate in `app.ts` registers only when `NODE_ENV=production`, and Vite serves the client unauthenticated). Use `npm run acceptance` (production server on port 4000, database `server/data/acceptance.sqlite`). The console prints the first-run invitation code.

## Server conventions

### App and routes

- `createApp()` in `server/src/app.ts` must stay side-effect free (no `listen`, no file I/O). Only `index.ts` starts the server.
- All API routes are under `/api`. Unknown `/api/*` paths return JSON `404`.
- Three route groups come before `authMiddleware`: `authRouter` (login, refresh, logout), `healthRouter` (`GET /api/health`; adds `version` and `uptime` only for a valid JWT), and `POST /api/invitation/redeem`. To test the auth middleware, use a protected route such as `GET /api/auth/me`.
- Library-scoped routes go under `/api/libraries/:libraryId` behind `libraryScope` (`routes/libraryScope.ts`). Use `requireCapability` for writes and `sendError` (`routes/util.ts`) to map `db/errors.ts` errors to 400/404/409.
- Library roots come from the operator, not the web UI. `POST /api/libraries` and a `rootPath` change need `requireAdmin`. `validateRootPath` (`routes/libraries.ts`) resolves symbolic links, then accepts only a directory in `config.libraryRoots` that does not overlap the directory of `DATABASE_PATH`. An empty list rejects every path. Every rejected path gets the same error, so the reply does not show what exists on the server; keep it that way.
- Config comes from `loadConfig()` in `config.ts`; add new env vars there, in `.env.example`, and in the README table.

### Database

- Schema changes are new entries appended to `server/src/db/migrations.ts`. Never edit, reorder, or remove a released migration (`0001_init` is frozen since 0.1.0). A migration that rebuilds a table must set `disableForeignKeys` (`Migration` in `migrations.ts`, runner in `db/index.ts`): with foreign keys on, `DROP TABLE` cascades and deletes data. The runner checks `PRAGMA foreign_key_check` before the commit. Test a migration against a database with data made by the previous migrations, not only an empty one. Upgrade tests use `namesFrom(first)` (`test/helpers.ts`) for the migration names from `first` on; do not list the names by hand.
- `optimizeDatabase()` (`PRAGMA optimize`, `db/index.ts`) runs after open, before close, and when `JobManager` finishes a job. Without statistics SQLite can pick a slow index.
- Search (`db/search_operations.ts`) compiles a tag term with a value filter to `files.file_id IN (SELECT v.file_id FROM file_tag_values v ...)`. Keep this subquery uncorrelated; a correlated subquery runs once per file.
- Folders (`db/folder_operations.ts`) come from `locations.path` prefixes; there is no folder table. Query with a range scan (`childRange` in `db/folder_paths.ts`) on the `(library_id, path)` index. The API path uses `/`, the stored path uses `Path.sep`: convert at the route with `parseApiPath` and `toStoredPath`. Default folder previews use `PreviewService.extensions` (passed as `previewExtensions`); do not add a separate extension list.
- Wiki links (`db/wiki_links.ts`): `createTag` and `updateTag` give a tag a plain relationship to each tag its wiki links with `[[id|label]]` or `[[alias]]` (an alias shared by two tags links nothing; code is skipped). When a link leaves the wiki, the relationship goes too, but only when it is bare (no parent, component, or value, and no value points at it). Provenance is postponed by the user (it must cover all changes, not only tag links).
- Tag exemplars (`db/exemplar_operations.ts`, `tag_exemplars`) are per tag, so per library: nothing goes on `files`. One row per (tag, file); a `PUT` changes the polarity. `setExemplar` accepts only a file with a location in the tag's library. Reads need `can_read`, writes `can_create_tag`. An agent workflow reads exemplars; it does not write them.
- Tag export and import (`db/tag_transfer.ts`, format in `docs/TagExport.md`). The app-wide `express.json()` skips `TAG_IMPORT_PATH`, so the route parses its 50 MB body after the auth and capability checks. When you add a tag field or a tag value kind, add it to the export, the parser, and the import.

### Jobs and automations

- Jobs live in memory. At startup `index.ts` calls `failInterruptedJobRecords` to fail queued and running rows. Job summaries carry `canManage`; the client shows Halt and Delete only when it is true.
- Each `JobModule` declares `selection: SelectionSupport`. A file job parses `options.selection` with `parseSelection`. Do not add new `subpath` or ignore options (the legacy ones still parse).
  - `source: 'disk'` (library-scan) walks the filesystem with `SelectionWalker` (`JobModules/selection.ts`) and rejects `selection.query`.
  - `source: 'database'` (llm, decision, json-import) uses `DbSelectionWalker` (`JobModules/dbSelection.ts`): keyset pages of 500 `locations` rows on `path`, so an unscanned file is not in the selection. `selection.query` filters the directories only, not `fileIds`. `routes/librarySelection.ts` uses the same walker for the client.
- Automations are saved jobs (`automations` table, `db/automation_operations.ts`, `routes/automations.ts`). Only admins create, edit, and delete them. `canSeeAutomation` decides visibility. A run also needs `checkJobStart` (`routes/jobPermissions.ts`) for the runner: an automation does not give the creator's rights to the runner. `jobs.automation_id` links a job to its automation.
- `ADMIN_ONLY_DIRECT_START` (llm, decision) makes a direct `POST /api/jobs` admin-only. Both use `can_tag_files` in `LIBRARY_JOBS`, so automation visibility decides who runs them.

### LLM settings and jobs

- The LLM settings are server-wide and admin-only (`routes/settings.ts`, `db/settings_operations.ts`), stored as JSON in `meta` under `llm_settings` (no migration needed). The API key is write-only: `GET` returns `hasApiKey`; a `PUT` without `apiKey` keeps it, `''` clears it. The key must never go into job options, job status, or logs. A `PUT` without a decision field keeps the saved value.
- `services/llmClient.ts` makes the HTTP calls. `createServices(db, previewsDb, { fetch })` takes a fake `fetch` for tests.
- **`llm` job** (`JobModules/llm.ts`, client `lib/jobs/llm/`). It replaced `auto-tag` and `single-turn-llm` (migration `0007_llm_job_type`); options without `tools` get `['add_tag']`, and the old `valueKind` is ignored.
  - It reads the settings once, in `createJob`, and sends up to `maxConcurrentRequests` (1 to 50) conversations at a time.
  - `options.maxTurns` (1 to 20) limits requests per file. After a reply with tool calls, while turns remain, it sends one `tool` message per call (`toolResultText`; a missing call id becomes `call_<turn>_<index>`). With `maxTurns` above 1, the last request ends with a `user` message (`finalTurnMessage`), not a `system` message, because some chat templates (Qwen in llama.cpp) reject a late system message. The parser rejects `get_tag` when `maxTurns` is 1.
  - The first user message has the tag text (`buildTagText`, the `describeTag` data of each run tag with its hint) before the file part (`buildUserText`), so a prompt cache can reuse it.
  - `resolveRunTags` expands `options.tags`: a `recursive` entry adds descendants (`tag_ancestors`) but no categories; a non-recursive entry wins; at most `MAX_RESOLVED_TAGS` (200). Keep `expandLlmTags` (`lib/jobs/llm/tags.ts`) in step with it.
  - To add a tool: add it to `TOOL_NAMES`, `DEFAULT_TOOL_DESCRIPTIONS`, `buildToolDefinitions`, `parseToolCalls`, `applyToolCalls` (and `toolResultText`), and the client `TOOLS` list. `GET /api/llm/tools` gives the defaults to the form; `options.toolDescriptions` overrides them.
  - The status keeps the last 50 exchanges (image bytes replaced by a marker), `results`, `recommendations` (first 200), and `review` (first 500 files with an unsure entry). The client groups exchanges in `lib/jobs/llm/exchangeView.ts` (pure).
- **`decision` job** (`JobModules/decision.ts`, client `lib/jobs/decision/`) sends one request per image to the OpenRouter Decisions API (`POST {decisionBaseUrl}/decisions`, `llmClient.decide`), with the LLM API key, timeout, and `maxConcurrentRequests`.
  - Settings: `decisionBaseUrl`, `decisionModel`, `applyThreshold`, and `uncertainThreshold` (0 to 1, uncertain not above apply).
  - Each question is a `noul` question with key `tag_<id>`. It skips tags the file has already. At or above `applyThreshold` it applies the tag; at or above `uncertainThreshold` it lists the file in `review`.
  - `resolveQuestions` (in `createJob`) follows the same rules as `resolveRunTags`, plus a non-recursive category is a 400; at most `MAX_QUESTIONS` (200). Keep `expandQuestions` (`lib/jobs/decision/questions.ts`) in step with it.
  - Jev needs a PNG or JPEG, each side 256 to 1568 px, 78,400 px or more in total. `jevCanvasSize` keeps each side from 280 to 1568 and pads a long, thin image.

### Similar images

- The `similar-images` job (`JobModules/similarImages.ts`, client `lib/jobs/similarImages/`) finds re-encodes and re-uploads. It uses a 64-bit pHash (`services/fingerprint/`). It does not find bursts or other "similar" pictures.
- The job stores the pHash on the location (`db/location_phash.ts`: `phash_hi` and `phash_lo`, unsigned 32-bit; better-sqlite3 loses precision above 2^53) and reuses it for each location of the library with the same content hash. A generator supplies the pixels through the optional `PreviewGenerator.fingerprintPixels`. Do not add format checks to the job.
- A group is a file with more than one cluster (a cluster is the locations of one file with the same content hash). Merge, detach, and set cover are in `db/group_operations.ts`. Merge copies the data to the survivor and deletes the other files. Detach moves a cluster to a new file with a copy of the tags and records a `rejected` candidate, so the job does not propose the pair again.
- The shown location (the cover if present, else the first present location by path) gives a file its name, path, size, content, and preview (`getShownLocations`). Location content and previews have their own routes: `GET /api/locations/:id/content` (`routes/files.ts`) and `GET /api/previews/locations/:id`. Content replies use `Cache-Control: private, no-cache` with the content hash as ETag. Preview asset URLs carry `?v=`.
- Group routes: `routes/libraryMerges.ts` (merges, detach, candidates) and `PUT /files/:fileId/cover` in `routes/libraryFiles.ts`.
- Each run matches every selected location in its library. Fingerprints never cross a library. The job checks candidates per pair of files (`pending` or `rejected`): a rejected pair blocks the match, and a pending pair stops a second candidate. With `autoMerge: false` the job merges nothing and every match up to `reviewDistance` is a candidate. The client review list has a rapid mode (`lib/jobs/similarImages/RapidReview.svelte`, arrow keys); its merge sends `coverLocationId` to choose the cover.
- Jobs on database records take each file one time and read the shown location. Only json-import and similar-images use `eachLocation`.

### Sets

- A set (`file_sets`, `file_set_members`, `db/set_operations.ts`, routes in `routes/librarySets.ts`) links files of one library that are variants of one original. Each file keeps its own tags and can be in many sets. Sets differ from groups: a group is one file with many locations; a set links different files. Only a user makes a set (no job makes one).
- Search (`GET /files?sets=1`) and folder listing (`GET /folders?sets=1`) collapse sets. `groupBySets` makes an entry of a set only when 2 or more different matching files are in it, at the place of its first match; the first match is the cover. A file in many such sets shows in each. A set shows in a folder when 2 or more of its files have a direct location there; the set entry then holds all its matching files (the files of the folder first, the others with their shown location), so it does not follow the file system. With sets on, the server reads all matches, then pages the entries; a library with no set skips this.
- `lib/folders/FolderView.svelte` is the one tile view for the grid and folder modes (tiles, sets, selection, shift ranges). The grid passes search entries through `toGridEntries` (`lib/folders/gridEntries.ts`) with `tileMode="file"`. The Browse and Tag pages both ask for `sets` in both modes. A set shows as one tile (`SetTile`, a cover with a set icon and count); it never unfolds in place. A click selects its files. A double-click opens the set (`onOpenSet`): the Browse and Tag pages then show `lib/browse/SetView.svelte` (the files of `GET /sets/:setId` as plain tiles, with a Back button) in place of the grid. After a set write, call `notifySetsChanged()` (`lib/setsStamp.svelte.ts`). The context menu finds a set from `data-set-id` (a set tile, or the open set view, which also has `data-set-open`).
- Merge copies set membership to the survivor (`copyFileData`); merge undo restores it.

## Data model

- A **library** is a workspace: one `root_path`, its own `library_members` (via `roles` with capability flags), and its own `tags`/`aliases`. Libraries may not nest; `library_operations.ts` rejects overlapping roots.
- A **file** belongs to one library (`files.library_id`) and owns the tags, values, and exemplars. A **location** is one path in the library with its `content_hash`, `size`, and pHash. In one library, all locations with the same content hash have the same file. Nothing links across libraries. The same bytes in two libraries are two files.
- A file with no locations is deleted in the same transaction (`deleteFile` and `deleteFileIfEmpty` in `file_operations.ts`; `deleteFile` decreases `tags.file_count` first). When a scan finds new content at a known path, `moveLocation` moves the location to the file of the new content and `copyFileData` copies the tags, values, and exemplars to it. `findFileByContent` finds a file by library and content hash; `getLocationById` reads one location.
- **Visibility**: a file is visible when its `library_id` is one of the user's libraries. Read files and tags through the `getVisible*` helpers in `file_operations.ts` (or `visibleFilesClause`) and filter tags by `tags.library_id`. Never return raw tag or file rows from a route.
- Tag colors cascade: `tags.color` NULL inherits from the primary parent. The server resolves colors at read time (`db/tag_colors.ts`); pass a new query that returns a tag color through `withInheritedColors` or `resolveTagColors`.
- Sessions: one refresh token per login. `POST /api/auth/refresh` rotates the presented token; a rotated token that comes back after a 30-second grace time revokes all sessions of the user. A password change revokes all sessions and starts a new one. `authMiddleware` rejects a JWT whose user is gone or whose `iat` is older than `users.updated_at`. Login and redemption have in-memory failure limits (`rateLimit.ts`). Passwords: 8 or more characters, at most 72 UTF-8 bytes (`validation.ts`; client copy `passwordProblem` in `api.ts`).
- Page auth: `app.ts` serves `/login` and hashed `/assets/*` with no check. Every other page path checks the `jwt` cookie (`verifyJwtCookie`) and redirects to `/login` before any client JS runs. The client (`lib/api.ts`) renews an expired JWT through `/api/auth/refresh` and retries.
- TLS: `TLS_CERT_FILE` + `TLS_KEY_FILE` make `index.ts` serve HTTPS (and `createApp` adds HSTS).

## Client conventions

### Basics

- Svelte 5 runes (`$state`, `$effect`, `$props`), not legacy `export let` or stores unless needed. Runes work only in `.svelte` and `.svelte.ts` files, and importers must use the explicit `.svelte` extension (`import { navigate } from './lib/router.svelte'`).
- Styles: `<style lang="scss">`; shared variables in `client/src/styles/_variables.scss` (`@use '../styles/variables' as *;`).
- API calls go through `client/src/lib/api.ts` and accept an injectable `fetch`. On a 401 they refresh once and retry; concurrent 401s share one refresh. Only `login` and `redeem` skip this.
- Two Vite entries: `login.html` (public, `Login.svelte`) and `index.html` (the app shell, `App.svelte`). Add protected pages under `index.html`; keep the login page self-contained.
- Router: `client/src/lib/router.svelte.ts`, a small pushState router with no dependency. The query string is separate state: read it with `queryParam` and change it with `setQueryParam` or `navigate('/?path=a/b')`. The folder view keeps its folder in `?path=`. The Browse and Tag pages keep their last query and view in `localStorage` (`lib/pageState.ts`, keys `browse` and `tag`); `FileBrowser` stores them only when it has `stateKey`, so `BrowseFilesModal` does not change them.
- Use `showToast(message, kind)` from `lib/toast.svelte.ts`.

### Selection and window sync

- `lib/selection.svelte.ts` holds the selection. All windows of one browser profile that show the same library share it through `lib/windowSync.ts` (`BroadcastChannel`; the server has no part in it). A window sends the full selection after each change; the highest clock wins. Change the selection only through the functions of this module.
- A page calls `connectSelection(libraryId)` and does not clear the selection when it loads. A folder change calls `clearOwnSelection()`, which keeps a selection that another window made.
- Another window can change the selection at any time. A dialog or menu must read it once, when it opens, and send that value (`folders.selection()`).
- The selection can hold files that the page did not load: `loadSelectedFiles` (`lib/selectedFiles.svelte.ts`) gets them. `lib/browse/SelectionView.svelte` shows the selection in place of the grid (the count button in `GridControls`).
- `notifySetsChanged()` and `notifyRelationshipChanged()` also reach the other windows. A page that reloads its own data calls `announceRelationshipChange()`.

### Shared components: use these, do not write new ones

- **Tag list**: `lib/tagGraph/TagBrowser.svelte` on the Browse, Tag, and Manage tags pages. Logic in `tagGraph/browse.ts` (pure). Counts come from `POST /tag-counts`; `tagBrowserData.svelte.ts` reloads on `relationshipStamp()`.
- **Tags of one file**: `lib/tag/FileTagList.svelte` (grouping in `lib/tag/fileTags.ts`, pure). Pass the page's `TagGraphIndex` as `index`, or `libraryId` to let it load the graph.
- **Tag color picker**: `lib/tag/TagColorField.svelte` (has the Inherit option). An unresolved color shows `DEFAULT_TAG_COLOR`.
- **File picker**: `lib/browse/BrowseFilesModal.svelte` (the full `FileBrowser` in a dialog). It has its own selection (`beginLocalSelection`) and gives `onAdd` a `ClientSelection`.
- **Suggestion dropdowns**: `SuggestionList.svelte` + `handleSuggestionKey` (`lib/suggest/`), with `TagSuggestionRow` for tags. Users: `FileSearchInput`, `TagAutocompleteInput` (has a Create row; `allowCreate={false}` turns it off), `WikiEditor`, `PathBar`.
- **Tab rows**: `lib/Tabs.svelte`.

### Pages and features

- Browse (`/`): `BrowsePage.svelte` loads the library; the body is `lib/browse/FileBrowser.svelte`. Browse and Tag share `createFileSearch` (`lib/fileSearch.svelte.ts`), `GridControls`, `FileTile`, `TagPalette`, and the selection. On Browse, tag clicks and shortcuts edit the search text through `lib/browse/query.ts`. Keep `quoteTagName` there in step with `quoteWord` in `server/src/db/search_operations.ts`.
- Viewer: `lib/browse/SlideshowViewer.svelte`. To support a new file type, add a kind in `viewers.ts` and a branch in the viewer. Content comes from `GET /api/files/:id/content` (only `WEB_READY_MIME` in `server/src/routes/files.ts`, plus images that sharp converts).
- File page (`/files/:id`, `pages/FileDetailPage.svelte`): shows only database metadata. When EXIF or media metadata goes into the database, add it to `GET /files/:fileId` and this page.
- Manage tags (`/tags`, `/tags/:id`, `pages/ManageTagsPage.svelte`): tag browser, tag view (`TagDetailPage.svelte`), and a rail with a small graph and `TagManageInspector`. The graph logic is in `lib/tagGraph/` (`model.ts`, `layout.ts`, pure, tested); the graph is hand-written SVG with no dependency.
- Wiki editor: `lib/tag/WikiEditor.svelte` (Tiptap, stored as markdown). `TagDetailPage` loads it with a dynamic `import()`; keep Tiptap out of the main bundle. Links load only addresses that `isSafeHref` (`lib/tag/wiki.ts`) allows. Tests reach the editor as `element.editor`; `src/test-setup.ts` adds the `getClientRects` ProseMirror needs.
- Exemplars: `lib/tag/ExemplarsSection.svelte`, `ExemplarStrip.svelte`, `ExemplarModal.svelte`. Give `TagChip` the instance's `exemplar` when it has `attachedFileId`. After an exemplar write, call `notifyRelationshipChanged()`.
- Quick apply: `lib/tag/QuickApplyBar.svelte` (parser `lib/tag/quickApply.ts`, pure) on the Tag page; it sends one `POST /selection/batch`.
- Similar images: `FileTile` has a `mode` prop. `'file'` shows `×N` when `variantCount > 1`; `'location'` (folder view) shows `≈`. The file page has a "Locations" section, one row for each cluster (`lib/files/clusters.ts`, `clusterLocations`), with Make cover and Detach. The viewer takes `startLocationId`; only the opened slide uses its location. For a file with `variantCount > 1` it shows the strip "Versions of this file".
- Jobs: each job type registers in `client/src/lib/jobs/registry.ts` (label, `Options` form, `describe`/`counters`, optional `Details`, `selection`, `minimumVisibility`). Add a type under `lib/jobs/<type>/` and import it in `lib/jobs/index.ts`. Options forms get `libraryId` and `initial` and emit options without the library or selection. Admins edit automations in `lib/jobs/AutomationModal.svelte`; there is no automation page.
- Folder view: `client/src/lib/folders/`. A page registers `FolderContext` with `setFolderContext` and clears it on exit.
- Context menu (`client/src/lib/contextmenu/`): one delegated listener builds the menu from data attributes: `data-context="tag"` (+ `data-tag-id`, `data-tag-name`, `data-attached-file`, `data-exemplar`), `data-context="file"` (+ `data-file-id`, `data-file-name`), or `data-context="directory"` (+ `data-directory-path`, `data-directory-name`). `ContextMenuItem.children` makes a submenu (one level). The "Automations ▸" submenu reads `selectionAutomations()` (`lib/automations.svelte.ts`).

## Tooling notes

- Git hooks (Husky): pre-commit runs lint-staged; pre-push runs typecheck + test + build.
- npm 11 blocks install scripts unless they are in `allowScripts` in the root `package.json`. For a dependency with native or postinstall steps, run `npm install-scripts approve <pkg>` and commit the change.
- Prefer dependency versions published at least a week ago (`npm view <pkg> time`).
- `npm run build:standalone` (`scripts/build-standalone.mjs`) bundles the server with esbuild and embeds it and the client into Node 24 SEA binaries, then writes zips to `dist/`. `-- --target=host` builds one target.
- Releases: push a `vX.Y.Z` tag. The tag must match `version` in the root and `server/` `package.json`, and `CHANGELOG.md` must have a `## [X.Y.Z]` section (the release notes). `.github/workflows/release.yml` builds the zips (macOS on macOS, for `codesign`) and creates a draft release with `SHA256SUMS.txt`. Publish the draft by hand.
