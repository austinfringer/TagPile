# 08 — Client: API functions and job registry fields

**Depends on:** 07 (the server API).

## Goal

The client can call the automation API, and it knows which kinds of selection each job type accepts. This ticket adds no UI.

## Files

- Edit `client/src/lib/api.ts`
- Edit `client/src/lib/api.test.ts`
- Edit `client/src/lib/jobs/registry.ts`
- Edit `client/src/lib/jobs/libraryScan/index.ts`, `client/src/lib/jobs/jsonImport/index.ts`
- Edit `client/src/lib/jobs/*/index.test.ts`, if a test makes a definition literal

## Steps

### 1. `api.ts` types (put them next to the job types, after `JobSummary`)

```ts
export interface JobSelection {
  directories: string[];
  fileIds: number[];
  ignorePaths: string[];
}
/** The default selection saved with an automation. It never holds file ids. */
export interface SavedSelection {
  directories: string[];
  ignorePaths: string[];
}
export interface SelectionSupport {
  directories: boolean;
  files: boolean;
}

export type AutomationVisibility = 'private' | 'admins' | 'owners' | 'editors' | 'members';
/** In the order the visibility dropdown shows them. */
export const AUTOMATION_VISIBILITIES: { value: AutomationVisibility; label: string }[] = [
  { value: 'private', label: 'Only me' },
  { value: 'admins', label: 'Admins' },
  { value: 'owners', label: 'Library owners' },
  { value: 'editors', label: 'Library editors' },
  { value: 'members', label: 'All library members' },
];

export interface AutomationSummary {
  /* exactly the shape in tickets/00-overview.md */
}

export interface AutomationInput {
  name: string;
  jobType: string;
  options: Record<string, unknown>;
  selection: SavedSelection | null;
  visibility: AutomationVisibility;
}
```

Add `automationId: string | null;` and `automationName: string | null;` to `JobSummary`.

### 2. `api.ts` functions

Use the `apiRequest` helper (the same as `fetchCurrentUser`). Each function takes `fetchFn: typeof fetch = fetch` as its last parameter.

```ts
export async function fetchAutomations(
  filter: { libraryId?: number; acceptsFiles?: boolean } = {},
  fetchFn = fetch,
): Promise<AutomationSummary[]>; // GET /api/automations?libraryId=..&acceptsFiles=1 (omit absent params)
export async function fetchAutomation(id: string, fetchFn = fetch): Promise<AutomationSummary>;
export async function createAutomation(
  libraryId: number,
  input: AutomationInput,
  fetchFn = fetch,
): Promise<AutomationSummary>;
export async function updateAutomation(
  id: string,
  input: AutomationInput,
  fetchFn = fetch,
): Promise<AutomationSummary>;
export async function deleteAutomation(id: string, fetchFn = fetch): Promise<void>;
export async function runAutomation(
  id: string,
  selection: { fileIds?: number[]; directories?: string[] } = {},
  fetchFn = fetch,
): Promise<string>; // POST /api/automations/:id/run, returns the job id
```

- Encode `id` with `encodeURIComponent`.
- `createAutomation` sends `{ libraryId, ...input }`.
- Build the query with `URLSearchParams`.

### 3. Registry (`jobs/registry.ts`)

1. Import the type `SelectionSupport` from `../api`. Add these fields to `JobTypeDefinition`:
   ```ts
   /** Which selection kinds the job accepts; must match the server module. */
   selection: SelectionSupport;
   /** The widest visibility whose members can all run this job with these options. */
   minimumVisibility(options: unknown): 'owners' | 'editors' | 'members';
   ```
2. Add a helper. The automation page (ticket 11) uses it:
   ```ts
   const RANK = { private: 0, admins: 0, owners: 1, editors: 2, members: 3 } as const;
   /** A warning when some users who can see the automation cannot run it; null when all can. */
   export function visibilityWarning(
     type: string,
     visibility: AutomationVisibility,
     options: unknown,
   ): string | null;
   ```
   Rule: if `RANK[visibility] > RANK[definition.minimumVisibility(options)]`, return `'Some users who can see this automation do not have the library permission to run it.'`. In all other cases, and for an unknown type, return `null`.
3. In `libraryScan/index.ts`, add:
   - `selection: { directories: true, files: false }`
   - `minimumVisibility: () => 'owners'`
4. In `jsonImport/index.ts`, add:
   - `selection: { directories: true, files: true }`
   - `minimumVisibility: () => 'editors'`

   The seeded `editor` role has `can_tag_files` and `can_create_tag`.

## Tests

- `api.test.ts`: test each new function with a stubbed `fetchFn`. Check the URL, the method, and the body. Check that a non-OK reply throws the server's `error` text.
- Add `registry` tests in a new `client/src/lib/jobs/registry.test.ts`:
  - `visibilityWarning('library-scan', 'editors', {})` gives a warning.
  - `('library-scan', 'owners', {})` gives `null`.
  - `('json-import', 'members', {})` gives a warning.
  - `('json-import', 'private', {})` gives `null`.
  - An unknown type gives `null`.

## Done when

`npm run ci` passes.
