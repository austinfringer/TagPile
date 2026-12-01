# 02 — Database: `automations` table and `jobs.automation_id`

**Depends on:** nothing. (You can do it at the same time as 01.)
**Read first:** `tickets/00-overview.md`, and `AGENTS.md`: "Schema changes go in `server/src/db/migrations.ts`…".

## Goal

Store automations. Link each job to the automation that started it.

## Files

- Edit `server/src/db/migrations.ts`: **append** one entry. Do not touch `0001_init`.
- Edit `server/src/db/types.ts`
- Create `server/src/db/automation_operations.ts`
- Create `server/src/db/automation_operations.test.ts`
- Edit `server/src/db/index.test.ts` (migration upgrade test), or put that test in the new test file.
- Edit `server/src/db/job_operations.ts` (`createJobRecord`)

## Steps

### 1. Migration

Append this entry to `migrations`:

```ts
{
  name: '0002_automations',
  sql: `
    CREATE TABLE automations (
      id TEXT PRIMARY KEY,
      library_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      job_type TEXT NOT NULL,
      -- Job options without libraryId and selection; the server adds those when it starts the job.
      options TEXT NOT NULL CHECK (json_valid(options)),
      -- Saved default selection: { directories, ignorePaths }. NULL or empty directories: the run must give one.
      selection TEXT CHECK (selection IS NULL OR json_valid(selection)),
      visibility TEXT NOT NULL
        CHECK (visibility IN ('private', 'admins', 'owners', 'editors', 'members')),
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (library_id, name),
      FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
    );
    CREATE INDEX idx_automations_library ON automations (library_id);

    ALTER TABLE jobs ADD COLUMN automation_id TEXT
      REFERENCES automations (id) ON DELETE SET NULL;
  `,
},
```

SQLite allows `ADD COLUMN ... REFERENCES` only when the default is NULL. This column has no default, so it is NULL.

### 2. Types (`db/types.ts`)

```ts
export const AUTOMATION_VISIBILITIES = [
  'private',
  'admins',
  'owners',
  'editors',
  'members',
] as const;
export type AutomationVisibility = (typeof AUTOMATION_VISIBILITIES)[number];

export type AutomationRecord = {
  id: string;
  library_id: number;
  name: string;
  job_type: string;
  options: string; // JSON
  selection: string | null; // JSON
  visibility: AutomationVisibility;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
```

Add `automation_id: string | null;` to `JobRecord`.

### 3. `createJobRecord`

Add an optional `automationId?: string | null` to the job argument, and write it to the new column (`?? null`). The current callers keep working.

### 4. `db/automation_operations.ts`

Follow the style of `job_operations.ts`: plain functions that take `db` as the first argument, and `new Date().toISOString()` for the time stamps.

```ts
export type AutomationInput = {
  name: string;
  jobType: string;
  options: unknown;
  selection: { directories: string[]; ignorePaths: string[] } | null;
  visibility: AutomationVisibility;
};

export function validateAutomationName(name: unknown): string; // trims; 1..100 chars, else ValidationError('name must be 1 to 100 characters')
export function createAutomation(
  db,
  input: AutomationInput & { libraryId: number; createdBy: string },
): AutomationRecord;
export function getAutomation(db, id: string): AutomationRecord | undefined;
export function listAutomations(db, libraryIds: readonly number[]): AutomationRecord[]; // ORDER BY name COLLATE NOCASE; [] when libraryIds is empty
export function updateAutomation(
  db,
  id: string,
  input: AutomationInput,
): AutomationRecord | undefined;
export function deleteAutomation(db, id: string): boolean;
export function canSeeAutomation(
  record: AutomationRecord,
  viewer: { userId: string; isAdmin: boolean; role: LibraryRole | null },
): boolean;
```

- `createAutomation` uses `randomUUID()` from `node:crypto` for `id`. Store `options` and `selection` with `JSON.stringify`. Check `visibility` against `AUTOMATION_VISIBILITIES`. If the value is not in the list, throw a `ValidationError` (from `./errors.ts`). A duplicate name in the same library raises a SQLite UNIQUE error. Leave that error alone: `sendError` maps it to 409.
- `listAutomations` builds an `IN (...)` list. Import `inClause` from `./library_operations.ts`. It is already exported, and `file_operations.ts` uses it the same way.
- `canSeeAutomation` is pure. It makes no DB call. Use these rules:
  - `isAdmin` gives true.
  - `role === null` gives false (the viewer is not a member).
  - `private` gives `record.created_by === userId`.
  - `admins` gives false.
  - `owners` gives `!!role.can_manage_library`.
  - `editors` gives `!!role.can_tag_files`.
  - `members` gives true.
- `LibraryRole` is in `library_operations.ts`.

## Tests

`automation_operations.test.ts`:

- Create, get, list, update, and delete work. `list` sorts by name and filters by library.
- A duplicate name in the same library throws. The same name in two libraries is allowed.
- A name that is empty, or that has only spaces, or that has 101 characters, throws `ValidationError`.
- A bad visibility throws `ValidationError`.
- When you delete the library, its automations are deleted too.
- When you delete the creator (`deleteUser` from `auth_operations.ts`), `created_by` becomes NULL and the row stays.
- When you delete an automation, `jobs.automation_id` becomes NULL in a job that uses it.
- `canSeeAutomation` has a table test that covers every visibility for admin, owner, editor, viewer, and non-member. The roles come from the seeded `roles` table: owner, editor, viewer.

Migration upgrade test (required by `AGENTS.md`):

1. `openDatabase(':memory:')`, then `runMigrations(db, [migrations[0]!])`.
2. Insert a user, a library, and two job rows with plain SQL.
3. `runMigrations(db)`. Expect the return value to be `['0002_automations']`.
4. Expect both jobs to still exist with `automation_id === null`. Expect `automations` to be empty and usable: insert one row.

## Done when

- `npm run ci` passes.
- `0001_init` has no change (`git diff server/src/db/migrations.ts` shows only additions at the end).
