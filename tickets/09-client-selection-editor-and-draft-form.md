# 09 — Client: SelectionEditor, JobDraftForm, and the options form refactor

**Depends on:** 08.

## Goal

The library choice, the folder choice, and the ignore list move out of each job type's options form, into shared components:

- `SelectionEditor` edits a saved selection.
- `JobDraftForm` = job type + library + SelectionEditor + the options form of the type.

The Jobs-page inspector uses `JobDraftForm` now. Ticket 11 (the automation page) reuses it, and ticket 12 removes the inspector.

## Files

- Create `client/src/lib/jobs/SelectionEditor.svelte` and `SelectionEditor.test.ts`
- Create `client/src/lib/jobs/JobDraftForm.svelte` and `JobDraftForm.test.ts`
- Edit `client/src/lib/jobs/registry.ts` (`JobOptionProps`)
- Edit `client/src/lib/jobs/present.ts` and `present.test.ts` (`describeSelection`)
- Edit `client/src/lib/jobs/libraryScan/LibraryScanOptions.svelte`, `libraryScan/index.ts`, `libraryScan/index.test.ts`
- Edit `client/src/lib/jobs/jsonImport/JsonImportOptions.svelte`, `JsonImportOptions.test.ts`, `jsonImport/index.ts`, `jsonImport/index.test.ts`
- Edit `client/src/pages/JobsPage.svelte` and `JobsPage.test.ts`

## Steps

### 1. `JobOptionProps` (registry.ts)

```ts
export interface JobOptionProps {
  /** The library the job runs in. The form uses it for tag lookups. */
  libraryId: number;
  /** Options to start from when the form edits a saved automation. */
  initial?: Record<string, unknown>;
  /** The job-specific options, without libraryId and selection. `null` while the form is invalid. */
  onChange: (options: Record<string, unknown> | null) => void;
}
```

### 2. `LibraryScanOptions.svelte`

Remove all of its fields. The new content:

```svelte
<script lang="ts">
  import type { JobOptionProps } from '../registry';
  let { onChange }: JobOptionProps = $props();
  $effect(() => onChange({}));
</script>

<p class="hint">A library scan has no other options.</p>
```

Keep a small `<style>` for `.hint`. Copy the hint style that the file has now.

### 3. `JsonImportOptions.svelte`

- Remove the library `<select>`, the "Subfolder" input, the "Ignore list" textarea, and the `fetchLibraries` effect. Remove the related state (`libraries`, `loadError`, `libraryId`, `subpath`, `ignoreText`).
- Use the `libraryId` prop for each `TagAutocompleteInput`.
- Read `initial` **one time**, when the form is made. Use `untrack` from `svelte` or a plain `const` in the script body:
  - `paths`: map `initial.paths`. Each entry is `{ path, direct, tag }`. When the entry has a `tagId`, `tag` is `{ tagId, name: tagName ?? '#' + tagId, color: null }`. When `initial.paths` is not there, use one empty row.
  - `createIfMissing`, `color`, and `parent`. `parent` comes from `parentTagId` + `parentName`.
- The emitted object is the same as today, **without** `libraryId`, `subpath`, and `ignorePaths`. The rule for "valid" is the same as today, without the library check.

### 4. `SelectionEditor.svelte`

```ts
let {
  support,   // SelectionSupport
  value,     // SavedSelection | null — the starting value, read once
  onChange,  // (selection: SavedSelection | null, valid: boolean) => void
}: {...} = $props();
```

UI:

- A radio group named "Default selection" with these choices:
  - "Whole library". The output is `directories: ['.']`. Show this choice only when `support.directories`.
  - "These folders". This choice adds a textarea labeled "Folders", with one library-relative folder on each line. Show this choice only when `support.directories`.
  - "No default (choose files when it runs)". The output is `directories: []`. Show this choice only when `support.files`.
- A textarea labeled "Ignore list". Copy the placeholder and the hint text from the old `LibraryScanOptions.svelte`.
- The starting choice comes from `value`:
  - `null`, or empty directories, gives "No default". If that choice is hidden, use "Whole library".
  - `['.']` gives "Whole library".
  - Other directories give "These folders", and the textarea shows the directories.

Output, through an `$effect`:

- `directories`:
  - "Whole library" gives `['.']`.
  - "These folders" gives the trimmed lines that are not empty.
  - "No default" gives `[]`.
- `ignorePaths` = the trimmed lines of the ignore list that are not empty.
- If both lists are empty, the selection is `null`. In all other cases, the selection is `{ directories, ignorePaths }`.
- `valid` is `false` when "These folders" has no line, or when a line starts with `/` or has a `..` segment. In all other cases, `valid` is `true`.

### 5. `JobDraftForm.svelte`

```ts
export interface JobDraft {
  jobType: string;
  libraryId: number;
  options: Record<string, unknown>;
  selection: SavedSelection | null;
}
let {
  initial,              // JobDraft | undefined, read once
  libraryLocked = false,// true when editing a saved automation
  onChange,             // (draft: JobDraft | null) => void — null while anything is invalid
}: {...} = $props();
```

- Export `JobDraft` from a `<script module>` block, or from a `.ts` file next to the component. Ticket 11 imports it.
- The fields, in this order:
  1. "Job type" `<select>` (from `jobTypes()`).
  2. "Library" `<select>` (from `fetchLibraries()`). It is disabled when `libraryLocked`. Copy the loading, error, and empty states from the old `LibraryScanOptions.svelte`.
  3. `SelectionEditor`.
  4. The `Options` component of the type.
- Render `SelectionEditor` and `Options` inside `{#key `${jobType}:${libraryId}`}`, so that a change of type or library resets them. Pass `initial.options` and `initial.selection` only while the type and the library are still the initial ones.
- Do not render the `Options` component until the user has picked a library.
- Emit `null` until there is a library, the options are valid, and the selection is valid. After that, emit `{ jobType, libraryId, options, selection }`.

### 6. `describeSelection` (present.ts)

```ts
/** "Whole library", "Folders: a, b", "3 files", "Folders: a / 3 files", or null when nothing is known.
 *  Reads options.selection and falls back to the legacy options.subpath. */
export function describeSelection(options: unknown): string | null;
```

Use it in the `describe()` of both job types. Replace their own `subpath` and `ignorePaths` parts with it. Keep `Ignore list: N patterns`, but read the patterns from `selection.ignorePaths` and fall back to the legacy `ignorePaths`.

### 7. JobsPage inspector (interim until ticket 12)

- In the `<aside>`, replace the "Job type" `<select>` and the `{#key draftType}` block with `<JobDraftForm onChange={(d) => (draft = d)} />`.
- `queueDraft()` calls
  `startJob(draft.jobType, { ...draft.options, libraryId: draft.libraryId, selection: { ...draft.selection, fileIds: [] } })`.
- The "Queue job" button is disabled when `draft === null`, or when `draft.selection` is `null`, or when its `directories` is empty.
- Cancel and a successful queue reset the form: wrap it in `{#key resetCount}` and add 1 to `resetCount`.

## Tests

- `SelectionEditor.test.ts`:
  - The default output for `{directories:true, files:false}` is `['.']`.
  - "These folders" with `a` and `b/c` gives those two directories.
  - A line `../x` gives `valid` = `false`.
  - "No default" is hidden when `files: false`.
  - The ignore list is emitted.
  - A starting value restores the right radio button and the right text.
- `JobDraftForm.test.ts`: stub `fetch` for `/api/libraries`. Pick the library-scan type and a library. The emitted draft is `{ jobType: 'library-scan', libraryId: 3, options: {}, selection: { directories: ['.'], ignorePaths: [] } }`. When `libraryLocked`, the library select is disabled.
- `JsonImportOptions.test.ts`: change it to render with `libraryId: 3`. The emitted object has no `libraryId`. An `initial` value restores the rows, the tags, and `createIfMissing`.
- `present.test.ts` and the `*/index.test.ts` files: `describeSelection` works with the new shape and with the legacy shape.
- `JobsPage.test.ts`:
  - Update the "queues a new job" test. The POST body is now `{ jobType: 'library-scan', options: { libraryId: 3, selection: { directories: ['2023'], ignorePaths: [], fileIds: [] } } }`. To get it, choose "These folders" and type `2023` in "Folders".
  - In the "closes and reopens" test, use the "Folders" textbox in place of "Subfolder".
- Each component test calls `cleanup()` in `afterEach`.

## Done when

`npm run ci` passes.
