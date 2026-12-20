# T02-17: Docs

- **Sub-plan:** 02 File groups
- **Depends on:** T02-16
- **Size:** S

## Goal

Make the docs describe the new model and remove what sub-plan 01 wrote about primaries.

## Context

- `tickets/02-file-groups/PLAN.md` section 6 has the AGENTS.md text.
- Files: `AGENTS.md` (sections "Similar images", "Data model", and the client "Similar images" line), `README.md` (Similar images section, Rapid review keys, Limits), `docs/tags.md`, `docs/TagSearchAPI.md`, `CHANGELOG.md` (Unreleased section).
- Find old terms: `grep -rn "primary\|member\|file_merges\|resolvePrimary\|promoteForDeletion\|previous_file_id\|content-addressed\|memberCount" AGENTS.md README.md docs CHANGELOG.md`. Not every "primary" is about groups (tag aliases and parents also use it); change only the group ones.
- Write in the style AGENTS.md requires (Simplified Technical English, Orwell's rules).

## Steps

1. `AGENTS.md`: replace the "Similar images" server section and the data model lines with the text in PLAN section 6. Update the client "Similar images" line: `×N` and `≈` from `variantCount`, the file page "Locations" section with Make cover and Detach, and the viewer strip for files with `variantCount > 1`. Remove the `namesFrom` note only if it no longer applies (it still does; keep it).
2. `README.md`: describe groups as one file with several locations; Make cover in place of Make primary; the rapid review keys pick the cover. Remove the limit "a job run does not repair the gap".
3. `docs/tags.md` and `docs/TagSearchAPI.md`: the routes and fields from PLAN 3.8 and 3.9; `size` terms match any location.
4. `CHANGELOG.md`: one Unreleased entry: "Files belong to one library and can hold near-match copies; the similar-images job merges them."
5. `tickets/HANDOFF.md`: record that sub-plan 02 is done.

## Acceptance criteria

- [ ] The grep in Context finds no group-related "primary" or "member" text, no `file_merges`, and no `previous_file_id`.
- [ ] `npm run ci` passes (format check covers Markdown).

## Tests

- None.

## Verification

- `npm run ci`.

## Out of scope

- Code changes.
