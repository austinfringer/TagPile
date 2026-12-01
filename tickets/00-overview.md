# 00 — Automations and job selection: overview

Read this file before you start a ticket. It holds the decisions and the shared contracts. When a ticket and this file disagree, this file is correct. Tell the maintainer about the difference.

## Goal

An **automation** is a saved job: a job type, its options, and an optional default selection. An admin creates automations on a new "view automation" screen. Users run the automations that they can see:

- from the Jobs page (Run), or
- from the file context menu on the Browse and Tag pages (Automations ▸ name). This runs the automation on the current file selection. A toast confirms that the job is queued.

The tickets also make the job system generic. Each job that works on files gets one **selection** (directories, file IDs, and an ignore list). The job does not get its own `subpath` and `ignorePaths` fields.

Out of scope: the LLM auto-tag job. A later job module will add it. It will use the selection model from ticket 01.

## Decisions

1. **Only admins create, edit, and delete automations.**
2. **Each automation belongs to one library** (`library_id`). You cannot change the library after you create the automation, because the options hold tag IDs, and tags are per-library.
3. **Visibility** is one of these values:

   | value     | Who sees it (admins always see every automation)    |
   | --------- | --------------------------------------------------- |
   | `private` | The creator only                                    |
   | `admins`  | Admins only                                         |
   | `owners`  | Library members whose role has `can_manage_library` |
   | `editors` | Library members whose role has `can_tag_files`      |
   | `members` | Every member of the library                         |

4. **Run permission.** A user may run an automation when (a) the user can see it **and** (b) the user passes the normal capability check for that job type (`checkJobStart`, ticket 06). An automation never gives its creator's rights to the runner.
5. **Context menu.** The "Automations" submenu always runs on the current selection (`selectionIds()`). It does not use the file that the user right-clicked. The entry is disabled when the selection is empty. The submenu lists only the automations whose job type accepts file selections.
6. **Ignore list** applies to directory selections and to file-ID selections. A pattern matches against the library-relative path of the file.
7. **A selection can hold directories and file IDs together.** Later UI views will add directories to a selection.
8. **The automation screen** has these buttons: Save, Run (uses the saved selection), Run once (queues a job through `POST /api/jobs` and does not save), and Delete.
9. `POST /api/jobs` stays. Its permission rules stay the same.

## Shared contracts

### Selection

```ts
// server/src/JobModules/selection.ts (ticket 01); mirrored in client/src/lib/api.ts (ticket 08)
export type JobSelection = {
  directories: string[]; // library-relative, normalized; '.' means the whole library
  fileIds: number[];
  ignorePaths: string[];
};
export type SelectionSupport = { directories: boolean; files: boolean };
```

- In a job request, the selection is in the job options as `options.selection`.
- **Legacy shape.** Options without `selection` can still have the old top-level keys `subpath` and `ignorePaths`. The parser converts them to `{ directories: [subpath || '.'], fileIds: [], ignorePaths: ignorePaths ?? [] }`. If none of the three keys is present, the selection is the whole library: `{ directories: ['.'], fileIds: [], ignorePaths: [] }`.
- `selection` together with `subpath` or `ignorePaths` is an error.
- Support for each job type:
  - `library-scan`: `{ directories: true, files: false }`
  - `json-import`: `{ directories: true, files: true }`

### Database (ticket 02)

- New table `automations`.
- New column `jobs.automation_id`. The value is NULL for an ad-hoc job. It becomes NULL when someone deletes the automation.
- In an automation row, `options` does **not** hold `libraryId` or `selection`. The server adds them when the job starts.
- A saved `selection` holds only `directories` and `ignorePaths`. `fileIds` must be empty.
- A saved selection with empty `directories` (or a NULL selection) means "no default". A run of such an automation must give file IDs or directories. The run still uses the saved `ignorePaths`.

### HTTP API (ticket 07)

| Method & path                   | Who                  | Body / query                                                    | Reply                                                     |
| ------------------------------- | -------------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| `GET /api/automations`          | any user             | `?libraryId=N` (optional), `?acceptsFiles=1` (optional)         | `200 { automations: AutomationSummary[] }` (visible only) |
| `GET /api/automations/:id`      | any user             | –                                                               | `200 { automation }`, or `404` when it is not visible     |
| `POST /api/automations`         | admin                | `{ libraryId, name, jobType, options, selection?, visibility }` | `201 { automation }`                                      |
| `PUT /api/automations/:id`      | admin                | `{ name, jobType, options, selection?, visibility }`            | `200 { automation }`                                      |
| `DELETE /api/automations/:id`   | admin                | –                                                               | `204`                                                     |
| `POST /api/automations/:id/run` | visible + capability | `{ fileIds?: number[], directories?: string[] }`                | `201 { id }` (the job id)                                 |

```ts
interface AutomationSummary {
  id: string;
  libraryId: number;
  name: string;
  jobType: string;
  options: unknown; // without libraryId / selection
  selection: { directories: string[]; ignorePaths: string[] } | null;
  visibility: 'private' | 'admins' | 'owners' | 'editors' | 'members';
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  acceptsFiles: boolean; // module.selection.files
  acceptsDirectories: boolean; // module.selection.directories
  canEdit: boolean; // caller is admin
}
```

`JobSummary` (in `server/src/routes/jobs.ts` and in `client/src/lib/api.ts`) gets two new fields: `automationId: string | null` and `automationName: string | null`.

## Order of work

Do the tickets in number order. Each ticket must leave `npm run ci` green.

```
01 selection model ─┬─> 03 JobModule support ─┬─> 04 library scan
02 migration ───────┘                         └─> 05 json import
06 permissions extract ──> 07 automation routes (needs 02, 03)
08 client api + registry ─> 09 selection editor + options refactor
10 toasts
11 automation page (needs 08, 09, 10)
12 jobs page overhaul (needs 11)
13 context menu (needs 08, 10)
14 e2e + docs (needs all)
```

## Rules for every ticket

- Read `AGENTS.md` first. The most important rules:
  - Server imports use explicit `.ts` extensions.
  - Use Svelte 5 runes. A module with runes must be a `.svelte.ts` file. Import it with the `.svelte` extension.
  - Component tests must call `cleanup()` in `afterEach`.
  - Do not edit migration `0001_init`.
  - `createApp()` must have no side effects.
- Put each test file next to its code (`*.test.ts`).
- Do not add a dependency.
- Do not add or remove comments that are not part of your change.
- Before you finish, run `source ~/.nvm/nvm.sh && nvm use && npm run ci`. It must pass.
- Commit each ticket separately.
