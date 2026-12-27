# Flaky tests

Found on 2026-12-26. These tests pass on an idle machine and fail on a busy one, so a failed `npm run ci` can be a false alarm.

## 1. Wiki tests of the tag page

- Status: Confirmed (reproduced 3 times out of 3).
- Where: `client/src/pages/TagDetailPage.test.ts`.
- Tests:
  - `renders the wiki, opens [[tag]] links, and shows the hierarchy on its tab`
  - `edits the wiki with [[tag]] alias suggestions and saves it as markdown`
  - `creates a tag from the [[ suggestion list`
  - `cancels a wiki edit and shows the saved text again`
- Errors: `Unable to find` the textbox `Wiki writeup`, the toolbar `Formatting`, or the heading `Landscape Notes`.
- Likely cause (from the code and the test times, not proven): `TagDetailPage.svelte` loads `WikiEditor.svelte` with a dynamic `import()`. On a busy machine the first load takes longer than the 1 second that `findBy` waits. The first test fails after about 1.1 seconds. The next three fail in less than 0.3 seconds, because they read the editor with `getBy` before the load ends.
- Possible fix: import `WikiEditor.svelte` in the test file, or in a `beforeAll`, so the module is ready before the first test. Then wait for the editor with `findByRole`, not `getByRole`.

To reproduce, from the repository root on a 12-core machine:

```sh
for i in $(seq 36); do timeout 240 node -e 'for(;;){}' & done
sleep 45
(cd client && npx vitest run TagDetailPage)
kill $(jobs -p)
```

## 2. A test of the Manage tags page

- Status: Seen once. Not reproduced in 3 runs under the same load.
- Where: `client/src/pages/ManageTagsPage.test.ts`.
- One test timed out while the load average was about 40. The name of the test was not recorded.

## Workaround

Run `npm run ci` when the machine is idle. `VITEST_MAX_WORKERS=4 npm run ci` also passed while other work loaded the machine.
