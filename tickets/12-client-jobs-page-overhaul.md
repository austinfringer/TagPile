# 12 — Client: Jobs page overhaul

**Depends on:** 11.

## Goal

Remove the right-hand "New job" panel from the Jobs page. The header gets a "New automation" button, which opens the automation page. The page also lists the automations that the user can see, so that the user can run or open each one. A job card shows the automation that started the job.

## Files

- Edit `client/src/pages/JobsPage.svelte` and `client/src/pages/JobsPage.test.ts`
- Edit `client/src/lib/JobCard.svelte`
- Edit `client/src/pages/JobDetailPage.svelte` (one line)
- Edit `client/src/App.test.ts` (if a test refers to the panel)

## Steps

### 1. Remove the inspector

In `JobsPage.svelte`, remove these items:

- the `<aside id="new-job-panel">` block
- the "Hide new job" / "New job" toggle button
- the state `draft`, `queueError`, `queueing`, `inspectorOpen`, `resetCount`
- the functions `queueDraft` and `cancelDraft`
- the imports that only they use (`JobDraftForm`, `startJob`, `jobTypes`, `jobTypeDefinition`)
- the styles `.inspector*`, `.panel-toggle`, `.field`, `.label`, and `select`

`.jobs-layout` can then become a single column. Keep `.jobs-content`.

Change the empty-state text to "No jobs yet. Run an automation to start one.".

### 2. Header button

- Load the user with `fetchCurrentUser()` (catch the error and treat the user as not an admin).
- When the user is an admin, show `<Button label="New automation" accent onclick={() => navigate('/automations/new')} />` in `.summary`, after the pills.

### 3. Automations section

Put this section above the job list. It has the heading `<h2>Automations</h2>`.

- Load `fetchAutomations()` (no filter) one time when the page opens. Do not poll it.
- Show one row for each automation. Use a simple flex row with the same colors as `JobCard`:
  - The name is a link to `/automations/<id>`. Copy the `href` + `onclick` + `preventDefault` + `navigate` pattern of `JobCard`.
  - `jobLabel(a.jobType)`, the library name (from the `libraries` state that the page already loads), and the visibility label (from `AUTOMATION_VISIBILITIES`).
  - A "Run" button, disabled when `a.selection === null || a.selection.directories.length === 0`, with the title "This automation runs from a file selection". The button calls `runAutomation(a.id)`, then `showToast('Queued ' + a.name, 'success')`, then `refreshJobs()`. On an error, it calls `showToast(message, 'error')`.
- If the list is empty: "No automations yet." for an admin, and "No automations are shared with you." for other users.
- If the load fails, show the error in the `.error` style.

### 4. Job card

- `JobCard.svelte`: when `job.automationName` is set, show `<p class="automation">Automation: {job.automationName}</p>` under the subtitle. Style it like `.subtitle`.
- `JobDetailPage.svelte`: show the same line under its subtitle.

## Tests

`JobsPage.test.ts`:

- Delete these tests:
  - "closes and reopens the new job panel without resetting the draft"
  - "queues a new job once the options form reports valid options"
  - every other test that refers to the panel, "Queue job", or the "Library" combobox
- Update `stubFetch` so that it answers these requests:
  - `/api/auth/me` with `{ user: { id: 'u1', username: 'admin', isAdmin } }`
  - `/api/automations` with a list
- Add these tests:
  - An admin sees "New automation". A click on it navigates to `/automations/new`.
  - A user who is not an admin does not see "New automation".
  - The automations list renders the name, the type label, and the library name. A click on "Run" sends `POST /api/automations/<id>/run`.
  - "Run" is disabled for an automation with no default selection.
  - A job with `automationName: 'Nightly scan'` shows "Automation: Nightly scan".
- `App.test.ts`: the test "renders the job detail page" checks that "Queue job" is not there. Keep that assertion. It still passes.

## Done when

- `npm run ci` passes.
- `grep -r "new-job-panel\|Queue job" client/src` finds nothing, except the negative assertion in `App.test.ts`.
