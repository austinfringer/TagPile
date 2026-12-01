# 05 — JSON import: use the shared selection, add a file-selection mode

**Depends on:** 01, 03.

## Goal

`json-import` reads `options.selection`. It works in two modes, and both modes can be in one run:

- **Directory mode** (the current behavior): walk the directories, and import each `.json` sidecar into the data files that the sidecar describes.
- **File mode** (new): for each selected file, find that file's sidecar, and import it into **that file only**.

## Files

- Edit `server/src/JobModules/jsonImport.ts`
- Edit `server/src/JobModules/jsonImport.test.ts`
- Edit `client/src/lib/jobs/jsonImport/index.ts` (counter labels only)

## Steps

### 1. Options

```ts
export type JsonImportOptions = {
  libraryId: number;
  selection: JobSelection;
  paths: JsonImportPathOptions[];
  createIfMissing?: boolean;
  parentTagId?: number;
  color?: string | null;
  parentName?: string;
};
```

In `parseOptions`, remove the `ignorePaths` and `subpath` checks. Add `const selection = parseSelection(record, this.selection, 'JSON import');`. Return `selection` in place of `ignorePaths` and `subpath`. Do not change the other checks.

### 2. Walk with `SelectionWalker`

Remove these fields: `paths`, `isIgnored`, and `expandDirectory`. Add `private walker: SelectionWalker` and build it in the constructor, like in ticket 04.

Add `private applied = new Set<string>();`. Its key is `` `${jsonPath}\u0000${fileId}` ``. The job uses it to apply each (sidecar, file) pair at most one time, when a file is in a selected directory **and** in `fileIds`.

`execute()`:

```ts
const { entry, done } = this.walker.step();
if (done) {
  /* existing completion block */ return;
}
if (entry?.source === 'directory' && entry.path.toLowerCase().endsWith('.json')) {
  this.importSidecar(entry.path);
} else if (entry?.source === 'file') {
  this.importForFile(entry.path, entry.fileId);
}
```

Keep the `try/catch` and the final `stepComplete()`.

### 3. Split `importSidecar`

Break the current method into two parts. Do not change the behavior:

- `private readSidecar(jsonPath): { data: unknown } | null`
  - Adds 1 to `jsonFilesFound`.
  - Reads the file and parses it.
  - If the parse fails: adds 1 to `invalidJson`, records the error event, and returns `null`.
- `private applySidecar(jsonPath, data, fileIds: number[], targets: string[])`
  - This is the current loop over `this.options.paths`, from `let appliedAny = false` to the end of the method.
  - Before the loop, remove each fileId whose `applied` key exists. Add the keys of the fileIds that stay. If no fileId stays, return.

`importSidecar(jsonPath)` (directory mode) becomes: `readSidecar`, then `sidecarTargets`, then the location lookup (no change), then `applySidecar`.

### 4. `importForFile(path, fileId)` (file mode)

1. If `path` ends with `.json` (case-insensitive), the user selected a sidecar. Call `this.importSidecar(path)` and return.
2. Find the sidecar. Use the first candidate that is a regular file (`this.isExistingFile`):
   - `path + '.json'` (for example `photo.jpg.json`)
   - `Path.join(Path.dirname(path), stemOf(Path.basename(path)) + '.json')` (for example `photo.json`)
3. If no candidate exists: `counters.filesWithoutSidecar++`, then return.
4. Call `readSidecar(sidecar)`. If the result is `null`, return.
5. Call `applySidecar(sidecar, data, [fileId], [path])`.

Add the counters `filesWithoutSidecar: 0` and `filesNotInLibrary: 0` to `Counters`. In `status()` and before `jobComplete()`, copy these values:

- `entriesIgnored = walker.counters.ignored`
- `filesNotInLibrary = walker.counters.notInLibrary + walker.counters.missing`

### 5. Client labels

In `client/src/lib/jobs/jsonImport/index.ts`, append to `IMPORT_COUNTERS`:

```ts
{ key: 'filesWithoutSidecar', label: 'Files without sidecar' },
{ key: 'filesNotInLibrary', label: 'Files not found' },
```

Ticket 09 updates `describe()`. Do not change it here.

## Tests (`jsonImport.test.ts`)

- Update the `parseOptions` equality tests to the new shape (`selection: { directories: ['.'], fileIds: [], ignorePaths: [] }` and no `subpath` key).
- Keep all behavior tests as they are. They use legacy options.
- Add these file-mode tests (make the locations with the scan helper or with `fileOps.createLocation`, like the current tests do):
  - `photo.jpg` + `photo.jpg.json`, `selection: { fileIds: [photoId] }`. The job tags `photo.jpg`.
  - `photo.jpg` + `photo.png` + `photo.json`, `fileIds: [jpgId]`. The job tags **only** `photo.jpg`, not `photo.png`.
  - The selected file has no sidecar. `filesWithoutSidecar` is 1, and no file is tagged.
  - The user selected the `.json` file itself. The job imports it in the same way as directory mode.
  - An unknown file ID. `filesNotInLibrary` is 1.
  - `selection: { directories: ['.'], fileIds: [jpgId] }`. The job applies the values one time only: `valuesApplied` is the same as with directories alone.
  - An ignore pattern that matches the selected file's path. The file is skipped, and `entriesIgnored` is 1.

## Done when

- `npm run ci` passes.
- The old import behavior tests pass with no change to their assertions.
