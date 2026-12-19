# T01-21: Docs and AGENTS.md

- **Sub-plan:** 01 Similar image detection
- **Depends on:** all earlier tickets
- **Size:** S

## Goal

Document similar image detection for users and contributors.

## Context

- `tickets/01-similar-images/PLAN.md` section 6 has the AGENTS.md text.
- `AGENTS.md`: put the text as a new `### Similar images` section under "Server conventions", after "LLM settings and jobs". Add one line to "Pages and features" (client) about the tile badges, the file page section, and the viewer strip.
- `README.md`: a short user section "Similar images" near "LLM jobs".
- `CHANGELOG.md`: an entry under `### Added` of the unreleased version, and migration `0008_similar_images`.
- `docs/TagSearchAPI.md`: T01-13 and T01-14 added the routes; check them against the code.
- `docs/tags.md`: one paragraph that a group shows as one file in search and that location metadata terms match any file of the group.
- AGENTS.md writing rules: Simplified Technical English, short sentences, active voice.

## Steps

1. Add the AGENTS.md text from PLAN.md section 6. Check every name in it against the merged code and fix the differences.
2. README: what the job finds (re-encodes, re-exports, resized copies, re-uploads), what it does not find (rotations, crops, bursts), the two distances, how to review candidates, Make primary, and Detach.
3. CHANGELOG, `docs/tags.md`, and `docs/TagSearchAPI.md` as written in Context.
4. Note in the README that the global `GET /api/files/:id` shows a member without the group's tags.

## Acceptance criteria

- [ ] Every name in the new text exists in the code.
- [ ] `npm run format:check` passes.

## Tests

- None.

## Verification

- `npm run ci`.

## Out of scope

- Code changes.
