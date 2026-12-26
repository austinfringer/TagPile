# Jobs

A job does work on the files of one library. Jobs run one at a time. An **automation** is a saved job.

For routes, permissions, and reply shapes, see [api.md](api.md#jobs). For the `llm` and `decision` jobs, see [llm-jobs.md](llm-jobs.md). For the `similar-images` job, see [similar-images.md](similar-images.md). For the client side, see [../client/jobs.md](../client/jobs.md).

## Files

In `server/src/`:

| File                                         | Holds                                               |
| -------------------------------------------- | --------------------------------------------------- |
| `services/jobManager.ts`                     | The queue, the step loop, and the module contract   |
| `services/index.ts`                          | Module registration                                 |
| `db/job_operations.ts`                       | The `jobs` table                                    |
| `db/automation_operations.ts`                | The `automations` table and `canSeeAutomation`      |
| `routes/jobs.ts`, `routes/automations.ts`    | Routes                                              |
| `routes/jobPermissions.ts`                   | Who can start which job                             |
| `JobModules/selection.ts`                    | `parseSelection`, `SelectionWalker` (disk), ignores |
| `JobModules/dbSelection.ts`                  | `DbSelectionWalker` (database)                      |
| `JobModules/libraryScan.ts`, `jsonImport.ts` | The `library-scan` and `json-import` jobs           |

## Job manager

The queue is in memory. The `jobs` table records each job and its final state. At startup, `failInterruptedJobRecords` marks each `queued` or `running` row as `error`, because nothing can resume a job.

A module implements `JobModule`:

- `name`: the job type.
- `selection`: which selection kinds the job accepts, and `source` (`disk` or `database`).
- `parseOptions(raw)`: checks the options and returns them. It throws on bad input.
- `createJob(options, db, callbacks)`: returns a `Job` with `execute()`, `status()`, and an optional `halt()`. It can throw, for example for a tag of another library. The start then fails with `400`.

The manager calls `execute()` through `setImmediate`, so the server answers requests between steps. Each step must be small. After a step, the job calls one of:

- `stepComplete()`: schedule the next step.
- `jobComplete()`: the job is done.
- `jobFailed(error)`: the job ends with `error`.

A job with asynchronous work can delay `stepComplete()` until a slot is free. The manager ignores calls from a job that is not active.

`status()` gives the counters. The server saves them to `jobs.status_data` only when the job ends. A running job has them in memory only, so a restart loses them. Because the whole status goes into one JSON column, cap every list in it.

A halt calls `halt()`. A job with open handles or requests must release them there.

The manager runs `optimizeDatabase()` after each job that completes or fails. A halted job does not run it.

## Permissions

`routes/jobPermissions.ts` holds the rules:

- `LIBRARY_JOBS` gives the capabilities that each job type needs in its library. A type that is not in the list is admin-only.
- `checkJobStart` applies `LIBRARY_JOBS`. A missing or malformed `libraryId` passes, so that `parseOptions` gives the `400`.
- `ADMIN_ONLY_DIRECT_START` (`llm`, `decision`) makes a direct `POST /api/jobs` admin-only.

For the capability of each type and for who sees and manages a job, see [api.md](api.md#jobs).

## Selections

A job reads its files from `options.selection`: `{ directories, fileIds, ignorePaths, query }`. `parseSelection` checks it against the `SelectionSupport` of the module.

- A directory is a relative path inside the library root. `''` and `.` are the root.
- `fileIds` holds at most 10,000 files.
- `query` filters the files in `directories` only, not `fileIds`. Only a `database` job accepts it. `group_by:` is an error.
- The old options `subpath` and `ignorePaths` (outside `selection`) still parse. Do not add them to a new job.
- An ignore pattern is a glob with `*` and `?`. It matches the path from the library root or the name of one entry. So `cache` ignores each `cache` directory, but not `mycache`.

`selectionRoots` removes a directory that is inside another selected directory. For a file id, a job takes the first present location by path, not the cover.

### SelectionWalker (`source: 'disk'`)

It walks the file system, one call for each step. It passes over a path that no longer exists. When the library root does not exist, the walk fails. It uses `lstat` and does not follow symbolic links, so a link cannot show files outside the root or make a loop. It counts links and other special entries as skipped. It can give one file two times (from a directory and from `fileIds`). The job decides what to do then.

### DbSelectionWalker (`source: 'database'`)

It reads the `locations` rows, so a file that no scan has seen is not in the selection. It reads pages of 500 locations with a keyset on `locations.path`, so it has no size limit. It skips ignored paths and missing locations.

It gives each file one time. With `eachLocation: true`, it gives each present location (`json-import`, `similar-images`).

## Library scan

The job type is `library-scan`. Its source is `disk`, and it takes directories only.

1. **Forward pass.** The job walks the selection and hashes each regular file with SHA-256, 16 MiB for each step, so a large file does not block the server. It opens a file with `O_NOFOLLOW`, so a link that replaced the file after the `lstat` fails. Windows has no such flag.
2. **Reverse pass.** The job takes the locations of the selected directories that the forward pass did not see (`last_seen` is older than the start). It marks a location as missing when its path does not exist. It leaves ignored paths as they are. The forward pass clears the mark when it finds the path again.

For each path, in one transaction:

| Path  | Content                      | Result                                          |
| ----- | ---------------------------- | ----------------------------------------------- |
| known | same                         | Update `last_seen`.                             |
| known | new                          | Save over (see [data-model.md](data-model.md)). |
| new   | a file of the library has it | Add a location to that file.                    |
| new   | unknown                      | Make a file and a location.                     |

A read error fails the whole job.

## JSON import

The job type is `json-import`. It applies tags from JSON sidecar files. Its source is `database`, but it reads the sidecars and finds their targets on disk.

Sidecar rules:

- `photo.jpg.json` describes `photo.jpg` only.
- `photo.json` describes each file next to it with the base name `photo` and an extension other than `.json`.
- A symbolic link is not a target. A target needs a present location in the database.

A sidecar in the selection applies to all its targets. A selected data file uses `<name>.json`, else `<stem>.json`. The job applies each sidecar to each file one time. The walker gives each location, because two sidecars with the same bytes are one file but describe different files.

`options.paths` holds 1 or more rules. Each rule has a dot path into the JSON (objects only, not array indexes) and a mode:

- **Direct** (`direct: true`): each value is a tag name. The job finds the tag by any alias. With `createIfMissing`, it makes the tag under `parentTagId` with `color` (`null` inherits).
- **Value** (`tagId`): the job applies the tag and writes each value as a value of the tag. A boolean becomes text. `null` applies the tag only. A value that the file has already is not added again.

The create options belong to each rule. The top level of the options can hold old-style create options. These apply to each direct rule that has none. The single-rule form (`path`, `tagId` at the top level) also still parses.

A tag name that cannot be created counts as a create failure and does not stop the job.

## Automations

An automation holds a job type, options, a saved selection, and a visibility, in one library. A saved selection holds `directories` and `ignorePaths`, never files.

- The server removes `libraryId`, `selection`, `subpath`, and `ignorePaths` from the saved `options`, and adds them again at each run.
- On save, the route checks the options with `parseOptions` and a sample selection. It does not call `createJob`, so a tag that does not exist shows only at run time.
- A run goes through `checkJobStart` for the **runner**. An automation does not give the rights of its creator to the runner. `ADMIN_ONLY_DIRECT_START` does not apply, so `visibility` decides who can run an `llm` or `decision` automation.
- `canSeeAutomation` decides visibility. An admin sees all automations of the libraries where the admin is a member.

For the run body and the error replies, see [api.md](api.md#automations).

## How to add a job type

1. Write the module in `JobModules/`. Declare `selection`, and parse `options.selection` with `parseSelection`.
2. Register it in `services/index.ts`.
3. Add its capabilities to `LIBRARY_JOBS`. Add it to `ADMIN_ONLY_DIRECT_START` when only admins start it directly.
4. Add the client side ([../client/jobs.md](../client/jobs.md)).

## Tests

`services/jobManager.test.ts`, `routes/jobs.test.ts`, `routes/jobPermissions.test.ts`, `routes/automations.test.ts`, and `*.test.ts` in `JobModules/`. A module test drives `execute()` as the manager does. The scan and import modules take a fake `fs`; `test/fakeFs.ts` gives one.
