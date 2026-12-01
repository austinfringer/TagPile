# 07 — Server: automation routes

**Depends on:** 02, 03, 06 (and 04/05, so that the real modules accept `selection`).
**Read first:** `tickets/00-overview.md` (sections "HTTP API" and "Decisions").

## Goal

Add the HTTP API to list, create, edit, delete, and run automations. Add `automationId` and `automationName` to the job summaries.

## Files

- Create `server/src/routes/automations.ts`
- Create `server/src/routes/automations.test.ts`
- Edit `server/src/app.ts` (mount the router)
- Edit `server/src/routes/jobs.ts` (fields in `JobSummary`)
- Edit `server/src/routes/jobs.test.ts` (one assertion for the new fields)

## Steps

### 1. Router skeleton

```ts
export interface AutomationDeps { db: Db; jobManager: JobManager; }
export function automationsRouter({ db, jobManager }: AutomationDeps) { const router = Router(); ...; return router; }
```

Mount it in `app.ts` directly after `jobRouter`:

```ts
app.use('/api', automationsRouter({ db, jobManager: services.jobManager }));
```

### 2. Helpers (in the same file)

```ts
const isAdmin = (userId: string) => !!getUserById(db, userId)?.is_admin;

/** The automation, if the caller is a member of its library and may see it. Admins also need membership. */
function findVisible(
  req: Request,
): { record: AutomationRecord; admin: boolean; userId: string } | null {
  const userId = userIdOf(req);
  const record = getAutomation(db, String(req.params.id));
  if (!record) return null;
  const role = getMemberRole(db, record.library_id, userId);
  const admin = isAdmin(userId);
  if (!role || !canSeeAutomation(record, { userId, isAdmin: admin, role })) return null;
  return { record, admin, userId };
}

function present(record: AutomationRecord, admin: boolean): AutomationSummary {
  const support = jobManager.getModule(record.job_type)?.selection;
  return {
    id: record.id,
    libraryId: record.library_id,
    name: record.name,
    jobType: record.job_type,
    options: JSON.parse(record.options),
    selection: record.selection ? JSON.parse(record.selection) : null,
    visibility: record.visibility,
    createdBy: record.created_by,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    acceptsFiles: support?.files ?? false,
    acceptsDirectories: support?.directories ?? false,
    canEdit: admin,
  };
}
```

Export the type `AutomationSummary` from this file. Its shape is in `00-overview.md`.

`parseSavedSelection(raw: unknown)` returns `{ directories: string[]; ignorePaths: string[] } | null`, or it throws a `ValidationError`:

- `undefined` or `null` gives `null`.
- The value must be an object. If not, throw `'selection must be an object'`.
- If `fileIds` is present and has entries, throw `'a saved selection cannot hold files'`.
- `directories` (default `[]`) and `ignorePaths` (default `[]`) must be string arrays.
- If `directories` is not empty, validate it by calling `parseSelection({ selection: { directories, ignorePaths } }, { directories: true, files: false }, 'Automation')`. Use the normalized `directories` and `ignorePaths` from the result. Catch the `Error` and throw it again as a `ValidationError` with the same message.
- If `directories` is empty, trim each ignore pattern and drop the empty ones.
- If both lists are empty, return `null`. In all other cases, return `{ directories, ignorePaths }`. A saved selection with empty `directories` means "no default; the run must give a selection". The run still uses its `ignorePaths`.

`runOptionsFor(options, libraryId, selection)` gives `{ ...options, libraryId, selection }`.

`stripReserved(options)`:

- `options` must be a plain object. If not, throw `ValidationError('options must be an object')`.
- Return a copy without the keys `libraryId`, `selection`, `subpath`, and `ignorePaths`.

### 3. `validateBody(body, libraryId, userId)` (shared by POST and PUT)

1. `name = validateAutomationName(body.name)`.
2. `visibility` must be in `AUTOMATION_VISIBILITIES`. If not, throw `ValidationError`.
3. `jobType` must be a string, and `jobManager.getModule(jobType)` must exist. If not, throw `ValidationError('Unknown job type')`.
4. `options = stripReserved(body.options ?? {})`. `selection = parseSavedSelection(body.selection)`.
5. Check the options with a placeholder selection, because a saved selection can be `null`:
   ```ts
   const module = jobManager.getModule(jobType)!;
   const probe = selection?.directories.length
     ? selection
     : {
         ignorePaths: selection?.ignorePaths ?? [],
         ...(module.selection.directories ? { directories: ['.'] } : { fileIds: [1] }),
       };
   try {
     jobManager.validateOptions(jobType, runOptionsFor(options, libraryId, probe));
   } catch (e) {
     throw new ValidationError((e as Error).message);
   }
   ```
6. The admin who saves the automation must also be able to run it:
   `checkJobStart(db, userId, jobType, runOptionsFor(options, libraryId, probe))`.
   If the check fails, reply with its status and its error. Return a value that the caller can tell apart, or reply directly in the route.
7. Return `{ name, visibility, jobType, options, selection }`.

Wrap each route body in `try { ... } catch (e) { sendError(res, e); }`. `sendError` maps `ValidationError` to 400 and UNIQUE errors to 409.

### 4. Routes

- `GET /automations`
  - `libraryIds = accessibleLibraryIds(db, userId)`.
  - If `req.query.libraryId` is present, parse it with `parseId`. A malformed value gives 400. If the value is not in `libraryIds`, reply `200 { automations: [] }`. Do not reply 404, so that the reply does not show which libraries exist.
  - Get the list with `listAutomations`, and keep each automation for which `canSeeAutomation(record, { userId, isAdmin, role: getMemberRole(...) })` is true.
  - If `req.query.acceptsFiles === '1'`, keep only the automations whose `present().acceptsFiles` is true.
  - Reply `200 { automations: [...] }`.
- `GET /automations/:id`: `findVisible`. If the result is `null`, reply `404 { error: 'Automation not found' }`. If not, reply `200 { automation }`.
- `POST /automations`:
  - `requireAdmin(db, req, res)` from `util.ts`.
  - `libraryId` must pass `isPositiveInt`, and the admin must be a member of the library (`getMemberRole`). If not, reply `404 'Library not found'`.
  - Call `validateBody`, then `createAutomation`, then reply `201 { automation: present(...) }`.
- `PUT /automations/:id`:
  - `requireAdmin`.
  - `findVisible`. A `null` result gives 404.
  - If the body has a `libraryId` that is different from `record.library_id`, reply `400 'libraryId cannot change'`.
  - Call `validateBody` with `record.library_id`, then `updateAutomation`, then reply `200`.
- `DELETE /automations/:id`:
  - `requireAdmin`.
  - `findVisible`. A `null` result gives 404.
  - Call `deleteAutomation` and reply 204.
- `POST /automations/:id/run`:
  1. `findVisible`. A `null` result gives 404.
  2. Build the selection:
     ```ts
     const saved = record.selection ? JSON.parse(record.selection) : null;
     const { fileIds, directories } = req.body ?? {};
     const selection =
       fileIds !== undefined || directories !== undefined
         ? {
             directories: directories ?? [],
             fileIds: fileIds ?? [],
             ignorePaths: saved?.ignorePaths ?? [],
           }
         : saved && saved.directories.length > 0
           ? { ...saved, fileIds: [] }
           : null;
     if (!selection) return res.status(400).json({ error: 'This automation needs a selection' });
     ```
  3. `runOptions = runOptionsFor(JSON.parse(record.options), record.library_id, selection)`.
  4. `checkJobStart(db, userId, record.job_type, runOptions)`. If it fails, reply with its status.
  5. `try { id = jobManager.startJob(record.job_type, runOptions, userId, record.id); res.status(201).json({ id }); } catch (e) { res.status(400).json({ error: (e as Error).message }); }`. This matches `POST /jobs`.

### 5. Job summaries (`routes/jobs.ts`)

Add these fields to `JobSummary` and to `present()`:

```ts
automationId: record.automation_id,
automationName: record.automation_id ? (getAutomation(db, record.automation_id)?.name ?? null) : null,
```

`present` needs `db`. Pass it in, or make `present` a closure in `jobRouter`.

## Tests (`automations.test.ts`)

Use `createTestApp` and `loginTestUser` (the default user is an admin), and log in a second, non-admin user with `{ username: 'bob', isAdmin: false }`. Make libraries with `libOps.createLibrary` and members with `libOps.addMember`. Register a test module that has `selection: { directories: true, files: true }`, or use the real `json-import` and `library-scan` modules. Copy the setup of `routes/jobs.test.ts`.

These cases are required:

- Create: an admin who is a member gives 201. A non-admin gives 403. An admin who is not a member gives 404. A bad visibility, an unknown job type, bad options, or a saved selection with `fileIds` gives 400. A duplicate name in the same library gives 409.
- Stored options do not contain `libraryId`, `selection`, `subpath`, or `ignorePaths`.
- List: test each visibility (`private`, `admins`, `owners`, `editors`, `members`) with an owner, an editor, a viewer, and a non-member. The rules are in `canSeeAutomation`. Admins see everything in their libraries. `?libraryId` of a library that the caller does not belong to gives `[]`. `?acceptsFiles=1` hides `library-scan` automations.
- Get, update, delete: an invisible automation gives 404. A non-admin gives 403 on PUT and DELETE. A `libraryId` change gives 400.
- Run:
  - With the saved selection, the run gives 201, and the job's `options.selection` equals the saved selection with `fileIds: []`.
  - With `{ fileIds: [x] }`, the job's selection holds the file IDs and the saved `ignorePaths`.
  - With no saved selection and no body, the run gives 400. A saved selection `{ directories: [], ignorePaths: ['*.tmp'] }` with no body gives 400 too. The same automation with `{ fileIds: [x] }` gives 201, and the job's `ignorePaths` is `['*.tmp']`.
  - A create request with `selection: { directories: [], ignorePaths: [] }` stores `selection: null`.
  - A viewer who sees a `members` json-import automation gets **403** (no `can_tag_files`).
  - `GET /api/jobs/:id` of the new job returns `automationId` and `automationName`.
  - After you delete the automation, the same job shows `automationId: null` and `automationName: null`.
- `routes/jobs.test.ts`: one assertion that an ad-hoc job has `automationId: null`.

## Done when

`npm run ci` passes.
