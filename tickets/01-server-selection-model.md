# 01 — Server: shared job selection model

**Depends on:** nothing.
**Read first:** `tickets/00-overview.md` (section "Selection").

## Goal

Make one module that parses and walks a job **selection** (directories + file IDs + ignore list). Later tickets change `library-scan` and `json-import` to use it. The LLM job will use it too. This ticket does not change a job module's behavior.

## Files

- Create `server/src/JobModules/selection.ts`
- Create `server/src/JobModules/selection.test.ts`
- Edit `server/src/JobModules/libraryScan.ts` (move helpers out, re-export them)

## Steps

### 1. Move the shared helpers

Move these exports from `libraryScan.ts` to `selection.ts`. Do not change their code:

- `ScanStats`, `ScanFs` (interfaces)
- `isSafeSubpath`
- `globToRegExp`
- `makeIgnoreMatcher`

In `libraryScan.ts`, import them from `./selection.ts` and re-export them, so the current importers keep working (`jsonImport.ts`, `test/fakeFs.ts`, `libraryScan.test.ts`):

```ts
export { globToRegExp, isSafeSubpath, makeIgnoreMatcher } from './selection.ts';
export type { ScanFs, ScanStats } from './selection.ts';
```

Keep `OPEN_NO_FOLLOW` and `HASH_CHUNK_SIZE` in `libraryScan.ts`.

### 2. Types

```ts
export type JobSelection = {
  directories: string[];
  fileIds: number[];
  ignorePaths: string[];
};
export type SelectionSupport = { directories: boolean; files: boolean };

/** One file that the walker found. */
export type SelectionEntry =
  | { source: 'directory'; path: string; stat: ScanStats } // found on disk under a selected directory
  | { source: 'file'; path: string; fileId: number }; // a selected file id, at its location

export const MAX_SELECTED_FILES = 10_000;
```

### 3. `normalizeDirectory(dir: string): string`

```ts
Path.normalize(dir === '' ? '.' : dir).replace(/[\\/]+$/, '') || '.';
```

This is the same rule that `LibraryScanJob` uses today for `subpath`. Export the function.

### 4. `parseSelection(raw, support, jobLabel): JobSelection`

`raw` is the **whole options object** of the job (`Record<string, unknown>`).

1. Read `const { selection, subpath, ignorePaths } = raw`.
2. If `selection !== undefined` and (`subpath !== undefined` or `ignorePaths !== undefined`), throw `new Error('selection cannot be combined with subpath or ignorePaths')`.
3. **Legacy path.** If `selection === undefined`, then:
   - Check `subpath` exactly like `libraryScan.parseOptions` does today, with the same messages.
   - Check `ignorePaths` exactly like `libraryScan.parseOptions` does today, with the same messages.
   - Build `{ directories: [subpath || '.'], fileIds: [], ignorePaths: ignorePaths ?? [] }`.
4. **New path.** Otherwise:
   - `selection` must be a non-null object. If not, throw `'selection must be an object'`.
   - `directories` (default `[]`) must be a string array, and each entry must pass `isSafeSubpath`. If not, throw `'selection.directories must be relative paths inside the library root'`.
   - `fileIds` (default `[]`) must be an array of positive safe integers (use `isPositiveInt` from `../routes/util.ts`). If not, throw `'selection.fileIds must be positive integers'`.
   - `ignorePaths` (default `[]`) must be a string array. If not, throw `'selection.ignorePaths must be an array of strings'`.
5. Normalize each directory with `normalizeDirectory`. Remove duplicates from directories and from file IDs, but keep the first-seen order. Trim each ignore pattern, and drop the empty ones.
6. If `fileIds.length > MAX_SELECTED_FILES`, throw `` `selection may hold at most ${MAX_SELECTED_FILES} files` ``.
7. If both lists are empty, throw `'selection is empty'`.
8. If `directories.length > 0 && !support.directories`, throw `` `${jobLabel} does not support directory selections` ``.
9. If `fileIds.length > 0 && !support.files`, throw `` `${jobLabel} does not support file selections` ``.
10. Return the result.

Notes:

- A legacy options object gives exactly one directory. The job then behaves as it does today.
- The function throws plain `Error`s, because `JobManager.startJob` converts every parse error to a 400.

### 5. `class SelectionWalker`

```ts
export class SelectionWalker {
  readonly counters = { ignored: 0, skipped: 0, notInLibrary: 0, missing: 0 };
  constructor(args: {
    db: Db;
    libraryId: number;
    rootPath: string; // the library root_path
    selection: JobSelection;
    fs: ScanFs;
  });
  /** Does at most one filesystem call or one entry. `done` is true when nothing is left. */
  step(): { entry?: SelectionEntry; done: boolean };
  /** The directories that the walk covers, after the walker removed nested ones. */
  readonly roots: string[];
}
```

Constructor:

- `roots` = the selected directories, without each directory that is inside another selected directory. A directory `d` is inside `e` when `e === '.'`, or when `d.startsWith(e + Path.sep)`.
- `stack` = `[...roots].reverse()`, so the first root is walked first.
- `isIgnored` = `makeIgnoreMatcher(selection.ignorePaths)`.
- File IDs are loaded lazily (see below). Keep `selection.fileIds` for later.

`step()`, directory phase (while `stack` is not empty):

1. `path = stack.pop()`.
2. If `isIgnored(path)`: `counters.ignored++`, then return `{ done: false }`.
3. `stat = fs.lstatSync(Path.join(rootPath, path))`. Do not catch errors. A missing selected directory makes the job fail, as it does today.
4. If it is a directory, push `fs.readdirSync(...)` mapped through `Path.join(path, name)`, then return `{ done: false }`.
5. If it is a regular file, return `{ entry: { source: 'directory', path, stat }, done: false }`.
6. In all other cases (symbolic link, socket, and so on): `counters.skipped++`, then return `{ done: false }`.

`step()`, file phase (after the stack is empty):

1. On the first call, build `fileQueue` from `fileOps.getLocationsInLibrary(db, fileIds, libraryId)`:
   - Keep the order of `selection.fileIds`.
   - If an ID has no entry in the map: `counters.notInLibrary++`. An unknown ID and an ID in another library give the same count. This is on purpose, so the job does not show that a file exists elsewhere.
   - If all locations of an ID have `missing !== 0`: `counters.missing++`.
   - In all other cases, queue `{ fileId, path }` with the first location that is not missing. The map is ordered by path.
2. `next = fileQueue.shift()`. If there is no next item, return `{ done: true }`.
3. If `isIgnored(next.path)`: `counters.ignored++`, then return `{ done: false }`.
4. Return `{ entry: { source: 'file', path: next.path, fileId: next.fileId }, done: false }`.

The walker does **not** remove a file that is in a selected directory and also in `fileIds`. Each job decides how to handle duplicates. Write this in a doc comment.

## Tests (`selection.test.ts`)

Use `fakeFs` from `../test/fakeFs.ts`, `createTestDb` from `../test/helpers.ts`, and the library and location helpers that `libraryScan.test.ts` uses to make a library and locations. Copy its setup.

`parseSelection`:

- `{}` gives `{ directories: ['.'], fileIds: [], ignorePaths: [] }`.
- `{ subpath: 'a/', ignorePaths: ['*.tmp'] }` gives `{ directories: ['a'], ..., ignorePaths: ['*.tmp'] }`.
- `{ selection: {...}, subpath: 'a' }` throws.
- `{ selection: { directories: ['../x'] } }` throws.
- `{ selection: { directories: ['/abs'] } }` throws.
- `fileIds: [0]`, `[-1]`, `[1.5]`, and `['1']` each throw.
- Duplicates are removed (`['a', 'a/']` gives `['a']`, and `[3, 3, 4]` gives `[3, 4]`).
- An empty selection throws.
- `{ files: false }` support with file IDs throws `'X does not support file selections'`. The directory case gives the matching message.
- `MAX_SELECTED_FILES + 1` IDs throws.

`SelectionWalker`:

- It walks one directory and gives every regular file. It counts a symbolic link (`SymLink`) as skipped.
- `directories: ['.', 'a']` walks `.` only (`roots` is `['.']`).
- `directories: ['a', 'b']` walks both. Neither one is nested in the other.
- An ignore pattern skips an ignored directory without expanding it, and it skips a matching file ID.
- File IDs: a known file gives `{ source: 'file', path, fileId }`. An unknown ID or an ID in another library adds to `notInLibrary`. A file with only missing locations adds to `missing`.
- Each `step()` call makes at most one `readdirSync` or `lstatSync` call. Wrap the fake fs functions with `vi.fn` and count the calls.

## Done when

- `npm run ci` passes.
- The `libraryScan.test.ts` and `jsonImport.test.ts` suites pass with no edits.
