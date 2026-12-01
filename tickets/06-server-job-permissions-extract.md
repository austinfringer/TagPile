# 06 — Server: move the job start permission check into its own module

**Depends on:** nothing. (It is a refactor with no change to behavior.)

## Goal

`POST /api/jobs` and the new `POST /api/automations/:id/run` (ticket 07) must use the **same** capability rules. Move these rules out of `routes/jobs.ts`.

## Files

- Create `server/src/routes/jobPermissions.ts`
- Create `server/src/routes/jobPermissions.test.ts`
- Edit `server/src/routes/jobs.ts`

## Steps

1. Move `LIBRARY_JOBS` and `libraryIdOf` from `routes/jobs.ts` to `routes/jobPermissions.ts`, and export both.
2. Add this function to `jobPermissions.ts`:
   ```ts
   export type JobStartCheck = { ok: true } | { ok: false; status: 403 | 404; error: string };

   /** The rule for starting a job. A library job needs its capabilities in its library.
    *  Every other job type is admin-only. A missing or malformed libraryId passes, so that
    *  parseOptions gives the 400. */
   export function checkJobStart(
     db: Db,
     userId: string,
     jobType: unknown,
     options: unknown,
   ): JobStartCheck;
   ```
   Move the body of the current `router.post('/jobs')` check into this function, with no change to the logic:
   - `!role` gives `{ ok: false, status: 404, error: 'Library not found' }`.
   - A missing capability gives `403 'Forbidden'`.
   - A type that is not a library job and a caller who is not an admin give `403 'Forbidden'`.
3. In `routes/jobs.ts`:
   ```ts
   const check = checkJobStart(db, userId, jobType, options);
   if (!check.ok) return res.status(check.status).json({ error: check.error });
   ```
   `accessTo` still calls `libraryIdOf`. Import it.

## Tests

- `jobPermissions.test.ts`: test `checkJobStart` directly, with `createTestDb` and `createTestUser` and library membership from `library_operations.ts`. Cover each branch:
  - an admin with a non-library type
  - a non-admin with a non-library type (403)
  - a non-member (404)
  - a viewer with `json-import` (403)
  - an editor with `json-import` + `createIfMissing` (ok)
  - an editor with `library-scan` (403)
  - an owner with `library-scan` (ok)
  - a malformed `libraryId` (ok)
- The current `routes/jobs.test.ts` must pass with no change.

## Done when

`npm run ci` passes.
