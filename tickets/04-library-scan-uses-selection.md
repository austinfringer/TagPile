# 04 — Library scan: use the shared selection

**Depends on:** 01, 03.

## Goal

`library-scan` reads `options.selection`, so it can scan more than one directory. The old `subpath` and `ignorePaths` options still work, through the legacy path of `parseSelection`. The scan accepts directory selections only.

## Files

- Edit `server/src/JobModules/libraryScan.ts`
- Edit `server/src/JobModules/libraryScan.test.ts`

## Steps

### 1. Options type and parsing

```ts
export type LibraryScanOptions = {
  libraryId: number;
  selection: JobSelection;
};
```

`parseOptions(raw)`:

1. Keep the `must be an object` check and the `libraryId must be an integer` check.
2. Replace the `ignorePaths` and `subpath` checks with
   `const selection = parseSelection(raw as Record<string, unknown>, this.selection, 'Library scan');`.
   The legacy path of `parseSelection` keeps the old error messages (`subpath must…`, `ignorePaths must…`).
3. Return `{ libraryId, selection }`.

### 2. The job

In `LibraryScanJob`, remove the fields `paths`, `subpath`, and `isIgnored`, and remove the method `expandDirectory`. Add these fields:

```ts
private walker: SelectionWalker;
private isIgnored: (path: string) => boolean; // still needed for the reverse phase
```

In the constructor, after the library lookup:

```ts
this.walker = new SelectionWalker({
  db,
  libraryId: options.libraryId,
  rootPath: record.root_path,
  selection: options.selection,
  fs: scanFs,
});
this.isIgnored = makeIgnoreMatcher(options.selection.ignorePaths);
```

Change `execute()`. Keep the `try/catch` and the final `stepComplete()` as they are:

- **Forward phase, a file is being hashed** (`this.pending`): call `continueHash(this.pending)`. This does not change.
- **Forward phase, nothing is pending**:
  ```ts
  const { entry, done } = this.walker.step();
  if (done) {
    this.internalState = 'reverse';
    this.reverseRecords = this.staleRecords();
  } else if (entry?.source === 'directory') {
    const fd = this.fs.openSync(
      Path.join(this.libraryRecord.root_path, entry.path),
      OPEN_NO_FOLLOW,
    );
    this.pending = {
      path: entry.path,
      stat: entry.stat,
      fd,
      hash: crypto.createHash('sha256'),
      size: 0,
    };
    this.continueHash(this.pending);
  }
  ```
  `parseSelection` blocks file selections for the scan, so an entry with `source: 'file'` cannot occur here. Do not write a branch for it.
- **Reverse phase and the complete transition** do not change. Make sure that the state check order still lets the job finish when `reverseRecords` is empty.

`staleRecords()`:

```ts
const roots = this.walker.roots;
const prefixes = roots.includes('.') ? [] : roots.map((root) => root + Path.sep);
return fileOps
  .getStaleLocations(this.db, this.options.libraryId, this.scanStartTime, prefixes)
  .filter((record) => !this.isIgnored(record.path));
```

`getStaleLocations` already accepts a list of prefixes and joins them with `OR`.

Counters: keep `entriesIgnored` and `entriesSkipped` in `scanStatus`. Copy them from `walker.counters.ignored` and `walker.counters.skipped` in `status()` and before `jobComplete()`, so the persisted snapshot is correct.

## Tests (`libraryScan.test.ts`)

- Update the two `parseOptions` "returns options" tests to the new shape. For example:
  - `{ libraryId: 1, subpath: 'a', ignorePaths: ['b'] }` gives `{ libraryId: 1, selection: { directories: ['a'], fileIds: [], ignorePaths: ['b'] } }`.
  - `{ libraryId: 1 }` gives `directories: ['.']`.
- Keep every behavior test as it is. They use legacy options, and they must pass.
- Add these tests:
  - `selection: { directories: ['a', 'b'] }` scans both directories and nothing else. The reverse phase marks a missing location under `a` and one under `b`, but not one under `c`.
  - `selection: { fileIds: [1] }` fails `parseOptions` with `/does not support file selections/`.
  - `selection` together with `subpath` fails.

## Done when

- `npm run ci` passes.
- The old scan behavior tests pass with no change to their assertions.
