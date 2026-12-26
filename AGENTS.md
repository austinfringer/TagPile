# AGENTS.md

The developer guide for agents and contributors. Users read `README.md`. Detail is in `docs/`: `api.md` (HTTP API), `search.md` (query language), `tags.md` (tag model), `tag-export.md` (export format). Link to them; do not copy them here.

## Writing style

Write prose by Orwell's rules and ASD-STE100 Simplified Technical English (STE). Keep deliberate voice when the user wants it.

Orwell's rules:

1. Never use a metaphor, simile, or other figure of speech which you are used to seeing in print.
2. Never use a long word where a short one will do.
3. If it is possible to cut a word out, always cut it out.
4. Never use the passive where you can use the active.
5. Never use a foreign phrase, a scientific word, or a jargon word if you can think of an everyday English equivalent.
6. Break any of these rules sooner than say anything outright barbarous.

STE baseline:

- Short sentences, one statement each, with a clear subject and an active verb.
- One term for one thing. Familiar words with one meaning. Define or link a necessary technical term.
- Short noun groups. Procedures as direct instructions: condition, action, result.
- American spelling. Keep code, commands, and identifiers exact.

Use the terms of [Data model](#data-model) (library, file, location, cluster, variant, group, cover, merge, detach, save over, set) the same way everywhere.

## Stack

- npm workspaces: `client/` (Vite, Svelte 5 runes, SASS, TS), `server/` (Express 5, better-sqlite3, TS), `e2e/` (Playwright).
- Node 24 (`.nvmrc`; `source ~/.nvm/nvm.sh && nvm use` if the shell's node is older).
- TypeScript with `verbatimModuleSyntax` and `erasableSyntaxOnly`. Server imports use explicit `.ts` extensions.

## Commands

| Command                    | What it does                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `npm install`              | Install all workspaces and the Git hooks.                                           |
| `npm run dev`              | Server on :3000 (tsx watch), client on :5173 (Vite, proxies `/api`).                |
| `npm run build`            | Client to `client/dist`, server to `server/dist`.                                   |
| `npm start`                | The built server in production mode; it serves the client too.                      |
| `npm run acceptance`       | Build, then production server on `127.0.0.1:4000`, `server/data/acceptance.sqlite`. |
| `npm run build:standalone` | Standalone zips for four targets in `dist/`; `-- --target=host` makes one.          |
| `npm test`                 | Unit and component tests (Vitest). `test:watch` for watch mode.                     |
| `npm run test:e2e`         | Build, then Playwright against the real server.                                     |
| `npm run typecheck`        | `svelte-check` and `tsc` in all workspaces.                                         |
| `npm run lint`             | ESLint (`lint:fix` corrects).                                                       |
| `npm run format`           | Prettier (`format:check` only checks).                                              |
| `npm run ci`               | format:check, lint, typecheck, test, build. GitHub Actions runs the same.           |
| `npm run clean`            | Remove the build output.                                                            |

Workspace commands work too (`npm run test -w server`). Husky hooks: pre-commit runs `lint-staged` (ESLint `--fix`, Prettier); pre-push runs typecheck, test, and build.

**Before you finish any change, run `npm run ci`.**

## Testing

- Vitest, with `*.test.ts` next to the code.
- Server: `createTestApp()` and `createTestDb()` (`server/src/test/helpers.ts`, in-memory SQLite). Seed with `seedFile`, `seedLocation`, and `seedOrphanFile`, not raw SQL. HTTP tests use `supertest` with no real port. Test the auth middleware on a protected route such as `GET /api/auth/me`.
- Client: component tests (`@testing-library/svelte`, jsdom) must call `cleanup()` in `afterEach`; Vitest globals are off. `vite.config.ts` sets `resolve.conditions: ['browser']` only when `VITEST` is set: component tests need it, and the build must not get it.
- E2E (`e2e/tests/`, not in `npm run ci`): run it when a change touches login, sessions, pages, or security headers. Run `npx playwright install chromium` in `e2e/` one time. `e2e/global-setup.ts` seeds `TEST_USER` (there is no public signup).
- Manual testing: use `npm run acceptance`, not `npm run dev`, which has no page auth gate (it registers only when `NODE_ENV=production`). The console prints the first-run invitation code.

## Project layout

```
client/src/
  App.svelte, main.ts          app shell (index.html); matches routes on currentPath()
  Login.svelte, login-main.ts  login page (login.html, public, self-contained)
  pages/                       one component for each page
  lib/                         api.ts, router.svelte.ts, browse/, tag/, tagGraph/, folders/,
                               files/, contextmenu/, jobs/<type>/, suggest/, settings/
  styles/                      shared SCSS variables
server/src/
  app.ts                       createApp(): no listen(), no file I/O
  index.ts                     entry: opens the databases, starts HTTP or HTTPS, OPEN_BROWSER
  config.ts                    loadConfig(): environment variables
  db/                          migrations.ts and the data operations
  routes/                      Express routers
  JobModules/                  library-scan, json-import, llm, decision, similar-images,
                               and the selection walkers
  services/                    job manager, LLM client, preview cache,
                               previews/ (generators), fingerprint/ (pHash)
  test/                        shared test helpers
e2e/                           Playwright tests
docs/                          api.md, search.md, tags.md, tag-export.md
scripts/                       build-standalone.mjs, with-env.mjs
```

## Database migrations

- A schema change is a new entry appended to `server/src/db/migrations.ts`.
- Never edit, reorder, or remove a released migration. `0001_init` to `0004_location_indexes` shipped in v0.2.0; later entries freeze when they ship.
- A migration that rebuilds a table must set `disableForeignKeys`. With foreign keys on, `DROP TABLE` cascades and deletes data. The runner (`db/index.ts`) checks `PRAGMA foreign_key_check` before the commit.
- Test an upgrade on a database with data from the earlier migrations, not only an empty one. Get migration names with `namesFrom(first)`, not by hand.

## Server rules

- `createApp()` (`app.ts`) must stay side-effect free: no `listen`, no file I/O. Only `index.ts` starts the server.
- Add a new env var to `loadConfig()` (`config.ts`), `.env.example`, and the README table. (`index.ts` reads `OPEN_BROWSER` itself.)
- Library routes go under `/api/libraries/:libraryId` behind `libraryScope`. Use `requireCapability` for writes and `sendError` (`routes/util.ts`) for errors.
- Page auth: only `/login` and `/assets/*` skip the `jwt` cookie check (`verifyJwtCookie`). `authMiddleware` rejects a JWT whose user is gone or whose `iat` is older than `users.updated_at`.
- Library roots come from the operator. Creating a library and changing `rootPath` need `requireAdmin`. `validateRootPath` (`routes/libraries.ts`) resolves symbolic links, then accepts only a directory in `config.libraryRoots` that does not overlap the directory of `DATABASE_PATH`. Every rejected path gets the same error, so a reply does not show what exists on the server. Keep it so.
- Search (`db/search_operations.ts`) compiles a tag term with a value filter to `files.file_id IN (SELECT v.file_id FROM file_tag_values v ...)`. Keep this subquery uncorrelated: a correlated subquery runs once per file.
- Keep `optimizeDatabase()` (`PRAGMA optimize`) after open, before close, and after each job; without statistics SQLite can pick a slow index.
- Folders are `locations.path` prefixes, with no table. Query them with a range scan (`childRange`) on the `(library_id, path)` index. Convert the API path (`/`) to the stored path (`Path.sep`) at the route with `parseApiPath` and `toStoredPath`.
- Passwords: 8 or more characters, at most 72 UTF-8 bytes. `validation.ts` and the client `passwordProblem` (`lib/api.ts`) must match.
- Wiki links (`db/wiki_links.ts`) make plain relationships. When a link goes, its relationship goes only if it is bare (no parent, component, or value, and no value points at it). Provenance is postponed: it must cover all changes, not only links.
- Tag export and import (`db/tag_transfer.ts`): add a new tag field or value kind to the export, the parser, and the import. The app-wide `express.json()` skips `TAG_IMPORT_PATH`, so that route parses its 50 MB body after the auth and capability checks.
- Exemplars are per tag; nothing goes on `files`. An agent workflow reads exemplars and never writes them.
- Tag colors resolve at read time (NULL inherits from the primary parent). Pass a new query that returns a tag color through `withInheritedColors` or `resolveTagColors`.

### Previews

- `previews.sqlite` is disposable and has no migrations. Increase `CACHE_VERSION` (`services/previewService.ts`) when the stored format changes.
- Each media kind is one `PreviewGenerator` in `services/previews/`. Add no format or extension checks elsewhere: use `PreviewService.extensions`, and supply pHash pixels through `fingerprintPixels`.

### LLM settings

- Stored as JSON in `meta` under `llm_settings` (no migration). A `PUT` without a field keeps the saved value.
- The API key is write-only. It must never go into job options, job status, or logs.
- `services/llmClient.ts` makes the HTTP calls; `createServices(db, previewsDb, { fetch })` takes a fake `fetch` for tests.

### Sets

- A set (`file_sets`, `file_set_members`, `db/set_operations.ts`, routes in `routes/librarySets.ts`) links files of one library that are variants of one original. Each file keeps its own tags and can be in many sets. Sets differ from groups: a group is one file with many locations; a set links different files. Only a user makes a set (no job makes one).
- Search (`GET /files?sets=1`) and folder listing (`GET /folders?sets=1`) collapse sets. `groupBySets` makes an entry of a set only when 2 or more different matching files are in it, at the place of its first match; the first match is the cover. A file in many such sets shows in each. A set shows in a folder when 2 or more of its files have a direct location there; the set entry then holds all its matching files (the files of the folder first, the others with their shown location), so it does not follow the file system. With sets on, the server reads all matches, then pages the entries; a library with no set skips this.
- `lib/folders/FolderView.svelte` is the one tile view for the grid and folder modes (tiles, sets, selection, shift ranges). The grid passes search entries through `toGridEntries` (`lib/folders/gridEntries.ts`) with `tileMode="file"`. The Browse and Tag pages both ask for `sets` in both modes. A set shows as one tile (`SetTile`, a cover with a set icon and count); it never unfolds in place. A click selects its files. A double-click opens the set (`onOpenSet`): the Browse and Tag pages then show `lib/browse/SetView.svelte` (the files of `GET /sets/:setId` as plain tiles, with a Back button) in place of the grid. After a set write, call `notifySetsChanged()` (`lib/setsStamp.svelte.ts`). The context menu finds a set from `data-set-id` (a set tile, or the open set view, which also has `data-set-open`).
- Merge copies set membership to the survivor (`copyFileData`); merge undo restores it.

## Data model

- A **library** has one root directory (roots may not overlap), its own members and roles, and its own tags.
- A **file** belongs to one library (`files.library_id`) and holds the tags, values, and exemplars. A **location** is one path in the library, with `content_hash`, `size`, and pHash. In one library, all locations with one content hash belong to one file. Nothing links across libraries.
- A **cluster** is the locations of one file with one content hash. Each distinct hash is a **variant** (`FileSummary.variantCount`). A **group** is a file with more than one variant (the `×N` badge).
- A **set** links different files of one library (see [Sets](#sets)).
- The **cover** (`files.cover_location_id`) shows the file. The shown location is the cover if present, else the first present location by path, else the first location by path (`getShownLocations`).
- A file with no locations is deleted in the same transaction (`deleteFile`, `deleteFileIfEmpty`; `deleteFile` decreases `tags.file_count` first).
- **Save over** (a scan finds new content at a known path): `moveLocation` moves the location to the file with the new hash (or a new file), and `copyFileData` copies the tags, values, and exemplars.
- **Merge** (`db/group_operations.ts`) copies the data into the survivor, moves the locations and candidate rows, and deletes the other files. **Detach** moves one cluster to a new file with a copy of the tags and records the pair as `rejected`.
- **Visibility**: a file is visible when its `library_id` is one of the caller's readable libraries. Read files and tags through `getVisibleFile`, `getVisibleLocations`, and `getVisibleTags` (`file_operations.ts`) or `visibleFilesClause` (`library_operations.ts`), and filter tags by `tags.library_id`. Never return raw tag or file rows from a route.

## Jobs and automations

- Jobs live in memory and run one at a time; startup fails interrupted rows. The client shows Halt and Delete only when the summary has `canManage`.
- Register a module in `services/index.ts` and its library permission in `LIBRARY_JOBS` (`routes/jobPermissions.ts`).
- Each module declares `selection: SelectionSupport` and parses `options.selection` with `parseSelection`. Do not add new `subpath` or ignore options (the old ones still parse).
  - `source: 'disk'` (library-scan) walks the filesystem with `SelectionWalker` and rejects `selection.query`.
  - `source: 'database'` (json-import, llm, decision, similar-images) uses `DbSelectionWalker` over `locations`, so an unscanned file is not in the selection. `selection.query` filters the directories only, not `fileIds`. It gives each file one time, or each location with `eachLocation: true` (json-import, similar-images).
- Automations are saved jobs. Only admins create, edit, and delete them; `canSeeAutomation` decides visibility. A run also needs `checkJobStart` for the runner: an automation does not give the creator's rights to the runner.
- `ADMIN_ONLY_DIRECT_START` (llm, decision) makes a direct `POST /api/jobs` admin-only; otherwise automation visibility decides who runs them.

### llm job

`JobModules/llm.ts`, client `lib/jobs/llm/`.

- With `maxTurns` above 1, the last request ends with a `user` message (`finalTurnMessage`), not a `system` message: some chat templates (Qwen in llama.cpp) reject a late system message.
- The tag text (`buildTagText`) comes before the file part in the first user message, so a prompt cache can reuse it.
- `resolveRunTags` expands `options.tags`. Keep `expandLlmTags` (`lib/jobs/llm/tags.ts`) in step with it.
- To add a tool, change `TOOL_NAMES`, `DEFAULT_TOOL_DESCRIPTIONS`, `buildToolDefinitions`, `parseToolCalls`, `applyToolCalls` (and `toolResultText`), and the client `TOOLS` list.

### decision job

`JobModules/decision.ts`, client `lib/jobs/decision/`.

- Keep `expandQuestions` (`lib/jobs/decision/questions.ts`) in step with `resolveQuestions`.
- The Jev model takes only PNG or JPEG in a size range; `jevCanvasSize` sizes and pads the image.

### similar-images job

`JobModules/similarImages.ts`, client `lib/jobs/similarImages/`. A 64-bit pHash finds re-encodes and re-uploads, not bursts or other "similar" pictures.

- The pHash is stored on the location as `phash_hi` and `phash_lo`, two unsigned 32-bit halves, because better-sqlite3 loses precision above 2^53.
- Fingerprints never cross a library.
- Candidates are per pair of files. A rejected pair never matches again; a pending pair stops a second candidate.
- Group routes are in `routes/libraryMerges.ts`; merge undo snapshots are in memory (`db/merge_undo.ts`).

## Client rules

- Svelte 5 runes, not `export let` or stores. Runes work only in `.svelte` and `.svelte.ts` files. Import a `.svelte.ts` module with the explicit `.svelte` extension (`'./lib/router.svelte'`).
- Styles: `<style lang="scss">` with `@use '../styles/variables' as *;`.
- API calls go through `lib/api.ts` with an injectable `fetch`. A 401 refreshes one time (shared by concurrent calls) and retries; only `login` and `redeem` skip this.
- Add protected pages under `index.html` (route in `App.svelte`); keep `login.html` self-contained. Change the query string with `setQueryParam` or `navigate`.
- `lib/pageState.ts` keeps state in `localStorage`, `lib/sessionState.ts` in memory. `FileBrowser` stores state only with `stateKey`, so `BrowseFilesModal` does not change it.
- `lib/contextmenu/contextmenu.svelte.ts`:
  - Every library page must call `setActiveLibraryId`.
  - After a relationship, value, or exemplar write, call `notifyRelationshipChanged()`. Tag lists reload on `relationshipStamp()`.
  - A page with a folder view registers it with `setFolderContext` and clears it on exit.
  - Menu targets are `data-context="tag" | "file" | "directory"` elements with their `data-*` attributes (see `contextTargetFrom`).
- Keep `quoteTagName` (`lib/browse/query.ts`) in step with `quoteWord` (`server/src/db/search_operations.ts`).
- The viewer (`lib/browse/SlideshowViewer.svelte`) reads `/api/files/:id/content` and `/api/locations/:locationId/content`. For a new file type, add a kind in `viewers.ts`, a branch in the viewer, and, if needed, the type in `WEB_READY_MIME` (`routes/files.ts`).
- Keep Tiptap out of the main bundle: `WikiEditor.svelte` loads with a dynamic `import()`. Links load only addresses that `isSafeHref` allows.
- A job type is a directory `lib/jobs/<type>/`, imported in `lib/jobs/index.ts`, that registers a `JobTypeDefinition` (`lib/jobs/registry.ts`: label, `describe`, `counters`, `processedKey`, `selection`, `minimumVisibility`, `Options`, optional `Details`). Options forms emit options without the library or selection.
- The file page shows only database metadata. When EXIF or media metadata goes into the database, add it to `GET /files/:fileId` and the page.
- Reuse; do not write new ones: `showToast` (`lib/toast.svelte.ts`), `TagBrowser` (tag list), `FileTagList` (tags of one file), `TagColorField`, `BrowseFilesModal` (file picker, with its own selection from `beginLocalSelection`), `SuggestionList` with `handleSuggestionKey` and `TagSuggestionRow`, `Tabs`, `clusterLocations`.

### Selection and window sync

- `lib/selection.svelte.ts` holds the selection. All windows of one browser profile that show the same library share it through `lib/windowSync.ts` (`BroadcastChannel`; the server has no part in it). A window sends the full selection after each change; the highest clock wins. Change the selection only through the functions of this module.
- A page calls `connectSelection(libraryId)` and does not clear the selection when it loads. A folder change calls `clearOwnSelection()`, which keeps a selection that another window made.
- Another window can change the selection at any time. A dialog or menu must read it once, when it opens, and send that value (`folders.selection()`).
- The selection can hold files that the page did not load: `loadSelectedFiles` (`lib/selectedFiles.svelte.ts`) gets them. `lib/browse/SelectionView.svelte` shows the selection in place of the grid (the count button in `GridControls`).
- `notifySetsChanged()` and `notifyRelationshipChanged()` also reach the other windows. A page that reloads its own data calls `announceRelationshipChange()`.

## Tooling and releases

- npm 11 runs install scripts only for packages in `allowScripts` (root `package.json`). For a dependency with native or postinstall steps, run `npm install-scripts approve <pkg>` and commit the change.
- Use dependency versions published at least one week ago (`npm view <pkg> time`). `.github/dependabot.yml` follows this rule.
- `scripts/build-standalone.mjs` replaces the exact line `NODE_ENV=development` in `.env.example`. Do not change that line.
- Add a `CHANGELOG.md` entry under `## [Unreleased]` for each user-visible change.
- Releases: push a `vX.Y.Z` tag that matches `version` in the root and `server/` `package.json`, with a `## [X.Y.Z]` section in `CHANGELOG.md` (the release notes). `.github/workflows/release.yml` makes a draft release with the zips and `SHA256SUMS.txt`. Publish the draft by hand.

## Planning tickets

For large work, write a plan and tickets in `tickets/` before you change code:

```
tickets/<NN>-<slug>/PLAN.md               the sub-plan
tickets/<NN>-<slug>/T<NN>-<MM>-<slug>.md  one ticket (MM = order in the sub-plan)
```

- `PLAN.md`: Goal; Dependencies and assumptions; Design (data model, migrations, signatures, routes with request, response, errors, and permissions, UI, files); Risks and open questions; Ticket list with dependencies; the AGENTS.md update that the last ticket adds.
- A ticket is for a smaller model that has not seen the plan, so it must stand alone: header (sub-plan, depends on, size), Goal, Context, Steps, Acceptance criteria, Tests, Verification, Out of scope.
- One ticket is one focused change that leaves `npm run ci` green. Size S is 1 to 2 files plus tests; M is 3 to 5. Split anything larger.
- Give exact file paths, function names, type signatures, and table and column names.
- Planning writes tickets only; it does not change source code.
