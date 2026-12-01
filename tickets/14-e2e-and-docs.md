# 14 — End-to-end test and documentation

**Depends on:** all other tickets.

## Goal

One Playwright test covers the main workflow from the browser to the database. The project docs describe the new system, so that later contributors follow it.

## Files

- Edit `e2e/playwright.config.ts` (library root fixture + `LIBRARY_ROOTS`)
- Create `e2e/tests/automations.spec.ts`
- Edit `AGENTS.md`
- Edit `CHANGELOG.md`
- `docs/` needs no change. No file there documents the job API.

## Steps

### 1. Library fixture (`playwright.config.ts`)

Next to `DATABASE_PATH`, make a second temporary directory for the library. Add `realpathSync` and `writeFileSync` to the `node:fs` import.

```ts
// realpathSync: validateRootPath resolves links, and on macOS tmpdir() is behind a link.
const LIBRARY_ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'tagpile-e2e-lib-')));
writeFileSync(join(LIBRARY_ROOT, 'note.txt'), 'hello');
writeFileSync(join(LIBRARY_ROOT, 'note.txt.json'), JSON.stringify({ tags: ['e2e-auto'] }));
process.env.E2E_LIBRARY_ROOT = LIBRARY_ROOT;
```

Add `LIBRARY_ROOTS: LIBRARY_ROOT` to `webServer.env`. `parseLibraryRoots` in `server/src/config.ts` splits the value on `path.delimiter`, and each entry must be absolute. `validateRootPath` (`server/src/routes/libraries.ts`) accepts a directory that is inside a configured root (`isWithin`), so the library root can be `LIBRARY_ROOT` itself. If the server rejects it, check `isWithin` for the case where the two paths are equal. In that case, use a `lib/` subdirectory.

### 2. `automations.spec.ts`

Use the login steps of `login.spec.ts` (`TEST_USER` is an admin). Do the setup through `page.request`. It shares the cookies of the page after the login.

1. Log in.
2. `POST /api/libraries` with `{ name: 'E2E', rootPath: process.env.E2E_LIBRARY_ROOT }`. Save `libraryId`. The creator becomes the owner.
3. `POST /api/jobs` with `{ jobType: 'library-scan', options: { libraryId } }`. Poll `GET /api/jobs/:id` until `status === 'complete'` (use `expect.poll`).
4. **UI:** open `/jobs`, then click "New automation". Fill in:
   - Name "Import sidecars"
   - Job type "JSON import"
   - Library "E2E"
   - Default selection "No default"
   - JSON path `tags`, with Direct checked and "Create if missing" checked
   - Visible to "Admins"

   Click Save. Expect the URL to match `/automations/`.

5. **UI:** open `/tag`, click the `note.txt` tile (it gets selected), right-click it, hover "Automations", and click "Import sidecars".
6. Expect the toast "Queued Import sidecars on 1 file" to be visible.
7. Poll `GET /api/jobs` until a job with `automationName === 'Import sidecars'` is `complete`. Expect its `statusData.tagsCreated` to be `1`.
8. **UI:** open `/jobs`, and expect the text "Automation: Import sidecars" to be visible.

Keep the selectors role-based (`getByRole`, `getByLabel`), like the current specs.

### 3. `AGENTS.md`

Update these paragraphs. Keep the existing STE style: short sentences and active verbs.

- **Server conventions → Jobs.** Each `JobModule` declares `selection: SelectionSupport`. A file job parses `options.selection` with `parseSelection` and walks it with `SelectionWalker` (`JobModules/selection.ts`). Do not add new `subpath` or ignore options to a module. The legacy `subpath` and `ignorePaths` still parse.
- **Server conventions → Automations.** Automations are saved jobs in the `automations` table (`db/automation_operations.ts`, `routes/automations.ts`). Only admins create, edit, and delete them. `canSeeAutomation` decides visibility. A run also needs `checkJobStart` (`routes/jobPermissions.ts`) for the runner: an automation does not give the creator's rights to the runner. `jobs.automation_id` links a job to its automation.
- **Client conventions → Jobs.** The Jobs page has no inspector. Jobs start from the automation page (`/automations/new`, `/automations/:id`, `pages/AutomationPage.svelte`) through `JobDraftForm` + `SelectionEditor`. Options forms get `libraryId` and `initial`, and they emit options without the library or the selection. Each registry definition has `selection` and `minimumVisibility`.
- **Client conventions → Context menu.** On `/` and `/tag`, the menu adds "Automations ▸" from the `lib/automations.svelte.ts` cache (it loads in `setActiveLibraryId`). It runs on the current selection. `ContextMenuItem.children` makes a submenu (one level only).
- **Client conventions → Toasts.** Use `showToast(message, kind)` from `lib/toast.svelte.ts`. `<Toasts />` is mounted in `App.svelte`.
- **Router.** Add `/automations/new` and `/automations/:id` to the path list in the in-app navigation sentence.

### 4. `CHANGELOG.md`

`## [Unreleased]` already has an `### Added` list. Append to it, and add a `### Changed` section after it:

- Added: automations (saved jobs with visibility levels), the automation page, the Automations submenu in the file context menu, toasts, file selections for the JSON import, and scans of more than one folder.
- Changed: the Jobs page no longer has the New-job panel. Job options use `selection` (the old `subpath` and `ignorePaths` still work).

## Done when

- `npm run ci` passes.
- `npm run test:e2e` passes (run `npx playwright install chromium` from `e2e/` one time first).
