# 11 — Client: the "view automation" page

**Depends on:** 08, 09, 10.

## Goal

A full page at `/automations/new` and `/automations/:id`, like the tag and job detail pages. On this page:

- An admin creates, edits, runs, and deletes an automation.
- An admin also uses Run once (start the job and do not save it).
- A non-admin sees the automation read-only, and can run it.

## Files

- Create `client/src/pages/AutomationPage.svelte` and `client/src/pages/AutomationPage.test.ts`
- Edit `client/src/App.svelte` (routes)
- Edit `client/src/lib/router.svelte.ts` (doc comment that lists the paths)
- Edit `client/src/lib/Ribbon.svelte` (Jobs stays highlighted on `/automations/...`)
- Edit `client/src/App.test.ts` (route test)

## Steps

### 1. Routes (`App.svelte`)

Add these routes before the `jobIdFromPath` branch:

```svelte
{:else if path === '/automations/new'}
  <AutomationPage id={null} />
{:else if automationIdFromPath(path) !== null}
  {#key automationIdFromPath(path)}
    <AutomationPage id={automationIdFromPath(path)!} />
  {/key}
```

`automationIdFromPath` is the same as `jobIdFromPath`, with the regular expression `/^\/automations\/([^/]+)$/`.

Server: `app.ts` sends `index.html` for every page path that has a valid cookie (`/{*splat}`), so the server needs no change.

### 2. Ribbon

Give `NavItem` an optional `also?: string[]`. Set `also: ['/automations']` on the Jobs item. `isActive` also returns true when `path` starts with `` `${prefix}/` `` for each prefix in `also`.

### 3. Page props and loading

```ts
let { id }: { id: string | null } = $props();
```

- `fetchCurrentUser()` gives `isAdmin`.
- When `id !== null`: `fetchAutomation(id)`. If this fails, show the error text and a "← Back" button. Copy the breadcrumb of `JobDetailPage.svelte`, with `goBack('/jobs')`.
- `editable = isAdmin`. For `id === null` and a user who is not an admin, show "Only admins can create automations." and nothing else.

### 4. Layout

Copy the header style of `JobDetailPage.svelte` (`.detail`, `.breadcrumb`, `h1` in `$color-jobs-accent`).

- `<h1>`: the automation name, or "New automation".
- **Editable form** (admins):
  - "Name" text input. It is required; trim the value.
  - "Visible to" `<select>` with the items of `AUTOMATION_VISIBILITIES`. The default is `private`.
  - `<JobDraftForm initial={...} libraryLocked={id !== null} onChange={(d) => (draft = d)} />`. `initial` is built from the loaded automation: `{ jobType, libraryId, options, selection }`.
  - A warning line under the visibility select: `visibilityWarning(draft.jobType, visibility, draft.options)`, when the result is not `null`.
- **Read-only view** (non-admins): name, job type label (`jobLabel`), library name (from `fetchLibraries`), `describeSelection(...)` of the saved selection, and the `describe()` subtitle of the type (`jobSubtitle`). Pass `options: { ...automation.options, libraryId: automation.libraryId, selection: automation.selection }`.

### 5. Buttons

The buttons are in one row, at the bottom of the form:

| Button   | Shown when                 | Enabled when                                               | Action                                                                                                                                                                                                          |
| -------- | -------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save     | editable                   | `draft !== null && name !== ''` and nothing is saving      | `id === null`: `createAutomation(draft.libraryId, input)`, then `navigate('/automations/' + created.id)`. In all other cases: `updateAutomation(id, input)`, then reload. Then `showToast('Saved', 'success')`. |
| Run      | `id !== null`              | not dirty **and** the saved selection has directories      | `runAutomation(id)`, then `showToast('Queued ' + name, 'success')`                                                                                                                                              |
| Run once | editable                   | `draft !== null` and `draft.selection?.directories.length` | `startJob(draft.jobType, { ...draft.options, libraryId: draft.libraryId, selection: { ...draft.selection, fileIds: [] } })`, then a toast "Queued job"                                                          |
| Delete   | editable and `id !== null` | always                                                     | opens `ConfirmationModal` (title "Delete automation", confirmLabel "Delete"). When the user confirms: `deleteAutomation(id)`, then `navigate('/jobs')`                                                          |

- `input` is `{ name, jobType: draft.jobType, options: draft.options, selection: draft.selection, visibility }`.
- "Dirty" means that the draft, the name, or the visibility is different from the loaded automation. Compare `JSON.stringify` of `{ name, visibility, ...draft }` with the loaded values. Give Run a `title` of "Save your changes first" when the page is dirty.
- A failed call shows the error text in a `.error` line, and shows `showToast(message, 'error')`.

## Tests (`AutomationPage.test.ts`)

Stub `fetch` and route by URL: `/api/auth/me`, `/api/libraries`, `/api/automations/...`, `/api/jobs`. Use `@testing-library/svelte`. Call `cleanup()` in `afterEach`.

- New page, admin: fill in the name and pick `library-scan` and a library. Save sends `POST /api/automations` with `{ libraryId, name, jobType: 'library-scan', options: {}, selection: { directories: ['.'], ignorePaths: [] }, visibility: 'private' }`, and the page navigates to `/automations/<id>`.
- New page, a user who is not an admin: shows "Only admins can create automations.".
- Existing automation, admin: the fields are prefilled, and the library select is disabled. A name change makes Run disabled. Save sends `PUT`.
- Existing automation, non-admin: there are no inputs. "Run" sends `POST /api/automations/<id>/run`, and the toast text shows.
- Visibility `editors` with `library-scan` shows the warning.
- Run once sends `POST /api/jobs` with the draft, and creates no automation.
- Delete, after the confirmation, sends `DELETE` and navigates to `/jobs`.

`App.test.ts`: `navigate('/automations/new')` renders the heading "New automation" (the stub user is an admin).

## Done when

`npm run ci` passes.
