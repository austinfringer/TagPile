# Tickets

This directory holds the implementation tickets. Each sub-plan has a `PLAN.md`:

- `01-similar-images/`: similar image detection (implemented).
- `02-file-groups/`: files as per-library groups of locations (replaces the groups of 01).

## Layout

```
tickets/
  <NN>-<slug>/                  # one directory for each sub-plan (NN = sub-plan number)
    PLAN.md                     # the detailed plan for the sub-plan
    T<NN>-<MM>-<slug>.md        # one ticket (MM = order inside the sub-plan, 01, 02, ...)
```

## PLAN.md sections

1. **Goal**: what the sub-plan delivers, in 2 to 5 sentences.
2. **Dependencies**: the earlier sub-plans and the interfaces from them that this plan uses. If an earlier sub-plan is not implemented yet, list each assumption.
3. **Design**: data model, migrations, types and interfaces (TypeScript signatures), API routes (method, path, request, response, errors, permissions), UI changes, and the files to add or change.
4. **Risks and open questions**.
5. **Ticket list**: the tickets in order, with their dependencies (a small graph or a table).
6. **AGENTS.md update**: the convention text that the last ticket adds to `AGENTS.md`.

## Ticket format

Each ticket is a task for a smaller model that has not seen the plan. It must be complete without other context.

```markdown
# T<NN>-<MM>: <title>

- **Sub-plan:** <NN> <name>
- **Depends on:** <ticket ids, or "none">
- **Size:** S | M (S: 1 to 2 files plus tests; M: 3 to 5 files plus tests. Split anything larger.)

## Goal

<one paragraph>

## Context

<the files to read first, with paths, and the facts the implementer needs: existing functions, types, conventions from AGENTS.md that apply>

## Steps

1. <direct instruction, with exact file paths and names>
2. ...

## Acceptance criteria

- [ ] <a checkable result>

## Tests

- <test file path>: <the cases to cover>

## Verification

- `npm run ci` passes. (Name a narrower command first if useful, for example `npm test -w server -- jobManager`.)

## Out of scope

- <what the implementer must not do>
```

## Rules

- One ticket is one focused change that leaves `npm run ci` green.
- Give exact file paths, function names, type signatures, and table and column names.
- Write in the style that `AGENTS.md` requires (Simplified Technical English).
- Do not change source code in this directory's tasks. Tickets describe the work only.
