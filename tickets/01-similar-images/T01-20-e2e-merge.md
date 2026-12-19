# T01-20: E2E: merge a re-encoded image

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-16, T01-17, T01-18
- **Size:** M

## Goal

Add one end-to-end test that runs the similar images job on a PNG and a JPEG of one picture and checks that they act as one file.

## Context

- `e2e/tests/*.spec.ts`, run with `npm run test:e2e` (builds, starts the production server against a temp SQLite file; `e2e/global-setup.ts` seeds `TEST_USER`). Not part of `npm run ci`. Run `npx playwright install chromium` in `e2e/` one time.
- See `e2e/tests/folder-view.spec.ts` and `e2e/tests/automations.spec.ts` for how a test makes a library, writes files, scans, and starts a job.
- Make the two images in the test with sharp (a server dependency) or commit two small fixture files under `e2e/fixtures/` (make them with a script and record how).

## Steps

1. Write a PNG and a JPEG (quality 85) of one synthetic picture, and a third, different PNG, into the library root.
2. Scan the library. Start a "Similar images" job with default options and wait for it to finish.
3. Browse: check that the grid shows 2 tiles, one with the `×2` badge.
4. Tag the group tile with a new tag. Open the folder view and check that both locations show the tag in the inspector.
5. Open the file page of the JPEG. Check the "Similar files (2)" section. Click **Detach** and confirm. Check that Browse now shows 3 tiles and that the JPEG still has the tag.

## Acceptance criteria

- [ ] `npm run test:e2e -- similar` passes.

## Tests

- `e2e/tests/similar-images.spec.ts`.

## Verification

- `npm run test:e2e -- similar`, then `npm run ci`.

## Out of scope

- Candidate review in E2E.
