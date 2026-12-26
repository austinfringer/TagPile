# Jobs UI

The Jobs pages, automations, and the client part of each job type. For the server, see [jobs.md](../server/jobs.md), [llm-jobs.md](../server/llm-jobs.md), and [similar-images.md](../server/similar-images.md).

## Files

Paths are under `client/src/`.

| File                                                     | Holds                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `pages/JobsPage.svelte`                                  | Tabs **Queued jobs** and **Automations** (`?tab=`).                             |
| `pages/JobDetailPage.svelte`                             | One job: counters and the `Details` component of its type.                      |
| `lib/JobCard.svelte`                                     | One job in the list. The title link covers the card; the buttons stay above it. |
| `lib/jobs/registry.ts`                                   | `JobTypeDefinition` and the registry.                                           |
| `lib/jobs/index.ts`                                      | Imports each job type to register it.                                           |
| `lib/jobs/present.ts`                                    | Text for selections, durations, rates, and messages.                            |
| `lib/jobs/AutomationModal.svelte`                        | Create or edit an automation (admins).                                          |
| `lib/jobs/JobDraftForm.svelte`, `SelectionEditor.svelte` | Job type, library, default selection, and options.                              |
| `lib/automations.svelte.ts`                              | The automations that accept a selection, for the context menu.                  |
| `lib/jobs/<type>/`                                       | `libraryScan`, `jsonImport`, `llm`, `decision`, `similarImages`.                |

## Concepts

### Pages

The list and the detail page poll every 2 seconds. The detail page stops when the job is not `queued` or `running`. Halt and Delete show only when the job summary has `canManage`. **Run** on an automation starts it on its saved directories.

### Registry

Each type registers a `JobTypeDefinition`:

| Field                        | Use                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `label`                      | Name on cards and in the type list.                                                 |
| `describe(ctx)`              | Subtitle from the options.                                                          |
| `counters(ctx)`              | Stat tiles from the status data. The registry adds **Process rate**.                |
| `processedKey`               | The status key that counts processed files, for the rate.                           |
| `selection`                  | `{ directories, files }`. It must match the server module.                          |
| `minimumVisibility(options)` | The widest visibility whose members can all run it. A wider choice shows a warning. |
| `Options`                    | The options form.                                                                   |
| `Details`                    | Optional sections on the detail page.                                               |

The order of the imports in `index.ts` sets the order in the type list. An unregistered type shows its id.

A status can be live or the final snapshot. Old jobs can lack newer fields, so read options and status data defensively.

### Options forms

An `Options` component gets `libraryId`, `initial`, and `onChange`. It reports the job options without `libraryId` and `selection`, or `null` while the form is incomplete or invalid. It must read back its own saved output from `initial`, including the legacy shapes:

- json-import: a direct path with no create options of its own takes the old top-level ones, as the server does.
- llm: a saved job with no `tools` used `add_tag`. A job with no `maxTurns` had one turn.

`JobDraftForm` uses `initial` only for the saved job type and library. A change of either remounts the form.

### Automations

The dialog saves an automation, or runs the draft once when it has a default directory. The default selection is the whole library (`.`), a list of folders, or none (only for types that accept files), plus an ignore list. Folder lines cannot start with `/` or contain `..`.

`automations.svelte.ts` holds the list for the context menu. Call `refreshSelectionAutomations()` after a save or a delete. The context menu offers only automations that accept the kind of selection.

### Library scan and JSON import

The scan has no job options. Its details list duplicates and migrated paths. The JSON import form edits one row for each path; its details show per-path totals, imports, misses, and errors.

### llm

- The form edits the prompt, the tools and their descriptions, the tags (with `recursive` and a hint), the image size (256 to 4096), and the turns.
- `expandLlmTags` (`tags.ts`) must match the server `resolveRunTags`: entries without `recursive` first (a category too), then each recursive entry with its descendants but no category tag. Each tag shows one time. The form blocks a run above the server limit.
- The tools and turn limit are in `prompt.ts`. A tool that needs its result back (`needsTurns`) blocks a run with one turn.
- `toolDefinitions.ts` saves only descriptions that differ from the default.
- `exchangeView.ts` turns the request log into files, turns, and parts. It splits a `<think>` block from the output. Entry `i` of `applied` and `results` belongs to tool call `i`. The server keeps the last 50 requests, so the first turns of a file can be gone. Old jobs have no turn numbers, results, or tool names (an entry without a tool is `add_tag`).
- The details list **Files to review** and **Recommended tags**. **Import** creates the tag with the description as its wiki.

### decision

- `questions.ts` must match the server `resolveQuestions` (entry order, category rules, descendant order) and `DEFAULT_QUESTION_TEXT`. `{tag}` in the text becomes the tag name.
- `view.ts` is the client copy of the server status types.
- The details show files newest first, with a filter for uncertain answers.

### similar-images

- The form holds auto merge and the two distances (0 to 7). With auto merge on, the review distance cannot be below the merge distance.
- The details list the pending candidates (50 at a time) with **Merge** and **Not similar**, and load again when the job finishes. **Merge** sends no cover, so the server chooses the file that stays. The merge message takes the direction from the reply. A merge can change other pairs on the server, so the list loads its first page again after each.

**Rapid review** (`RapidReview.svelte`) shows one pair. The smaller file is on the left. Keys: Left or Right merges and keeps that side's cover; Down rejects; Up skips; Z undoes up to 10 decisions; Backslash shows the overlay.

- A merge or a rejection can change other pairs on the server, so the queue loads again after each. It never shows a pair that the server does not hold.
- A skip changes nothing on the server. The client sends skipped keys (`fileA-fileB`, smaller id first) so the list and total leave them out.
- Undo restores a merge on the server, puts a rejection back to pending, or returns a skipped pair. A `404` drops the undo entry.
- A **Canon** badge marks a file that already has more than one variant.
- `divergence.ts` draws the overlay: equal pixels dim grey, different pixels in a hot color. It uses the shape of the first image.

## Rules

- A new job type needs a registry entry that matches the server `selection` support.
- Keep the client copies of server rules in step (`expandLlmTags`, `expandQuestions`, limits).
- After a write that changes tags or files, call `notifyRelationshipChanged()`.
- Keep the automation dialog below `ConfirmationModal` (z-index 100) and `BrowseFilesModal` (110), which its forms can open.

## How to add a job type

1. Add the server module (see [jobs.md](../server/jobs.md)).
2. Add `lib/jobs/<type>/index.ts` with `registerJobType`, an `Options` component, and optional `Details`.
3. Import it in `lib/jobs/index.ts`.

## Tests

Each type has tests next to its components and pure helpers. `registry.test.ts` and `present.test.ts` cover the shared code. The pages take `pollMs` so tests can control polling.
