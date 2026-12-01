# 03 — JobManager: selection support and automation link

**Depends on:** 01, 02.

## Goal

Each job module declares which kinds of selection it accepts. The JobManager can look up a module, and it records the automation that started a job.

## Files

- Edit `server/src/services/jobManager.ts`
- Edit `server/src/JobModules/libraryScan.ts`, `server/src/JobModules/jsonImport.ts` (add the `selection` field only)
- Edit the test modules in `server/src/services/jobManager.test.ts` and `server/src/routes/jobs.test.ts` (and every other `JobModule` literal in the tests; search for `createJob(`)
- Edit `server/src/services/jobManager.test.ts` (new tests)

## Steps

1. In `jobManager.ts`, import the type `SelectionSupport` from `../JobModules/selection.ts`. Add this **required** field to `JobModule`:
   ```ts
   /** Which selection kinds this job accepts. `{ directories: false, files: false }` for a job that does not work on files. */
   selection: SelectionSupport;
   ```
2. Add the field to the modules:
   - `LibraryScanModule`: `selection = { directories: true, files: false };`
   - `JsonImportModule`: `selection = { directories: true, files: true };`

   Ticket 04 changes the scan's `parseOptions`, and ticket 05 changes the import's `parseOptions`, to use `parseSelection`. For now, add the field only.

3. Add `selection: { directories: false, files: false }` to each test `JobModule` literal, so the type check passes.
4. Add a public method:
   ```ts
   // eslint-disable-next-line @typescript-eslint/no-explicit-any
   public getModule(name: string): JobModule<any> | undefined {
     return this.modules.get(name);
   }
   ```
5. Change `startJob`:
   ```ts
   public startJob(
     moduleName: string,
     rawOptions: unknown,
     userId: string | null = null,
     automationId: string | null = null,
   ): string
   ```
   Pass `automationId` to `createJobRecord`. Ticket 02 added the parameter.
6. Add a method that checks options but does not queue a job (ticket 07 uses it when an admin saves an automation):
   ```ts
   /** Parses options as startJob would, without creating a job. Throws on invalid options or an unknown module. */
   public validateOptions(moduleName: string, rawOptions: unknown): unknown
   ```
   It uses the same unknown-module error message as `startJob`.

## Tests (`jobManager.test.ts`)

- `getModule('test-job')` returns the module. `getModule('nope')` returns `undefined`.
- `startJob(type, opts, userId, automationId)` writes `automation_id`. Insert an automation row first with `createAutomation` from ticket 02, because the column is a foreign key.
- `validateOptions` returns the parsed options. It throws on bad options and on an unknown module. It does not create a job record (`getJobs()` stays empty).

## Done when

`npm run ci` passes.
