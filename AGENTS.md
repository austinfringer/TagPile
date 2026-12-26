# AGENTS.md

The guide for agents and contributors. Users read `README.md`. Design detail is in `docs/`. Before you change an area, read its document in the [documentation map](#documentation).

## Writing style

Write prose by Orwell's rules and ASD-STE100 Simplified Technical English (STE). Keep deliberate voice when the user wants it.

Orwell's rules:

1. Never use a metaphor, simile, or other figure of speech which you are used to seeing in print.
2. Never use a long word where a short one will do.
3. If it is possible to cut a word out, always cut it out.
4. Never use the passive where you can use the active.
5. Never use a foreign phrase, a scientific word, or a jargon word if you can think of an everyday English equivalent.
6. Break any of these rules sooner than say anything outright barbarous.

STE baseline:

- Short sentences, one statement each, with a clear subject and an active verb.
- One term for one thing. Familiar words with one meaning. Define or link a necessary technical term.
- Short noun groups. Procedures as direct instructions: condition, action, result.
- American spelling. Keep code, commands, and identifiers exact.

Use the terms of the [data model](docs/server/data-model.md) (library, file, location, cluster, variant, group, cover, merge, detach, save over, set) the same way everywhere.

## Stack

- npm workspaces: `client/` (Vite, Svelte 5 runes, SASS, TS), `server/` (Express 5, better-sqlite3, TS), `e2e/` (Playwright).
- Node 24 (`source ~/.nvm/nvm.sh && nvm use` if the shell's node is older).
- TypeScript with `verbatimModuleSyntax` and `erasableSyntaxOnly`. Server imports use explicit `.ts` extensions.

## Commands

**Before you finish any change, run `npm run ci`.**

| Command              | What it does                                                    |
| -------------------- | --------------------------------------------------------------- |
| `npm run dev`        | Server on :3000, client on :5173.                               |
| `npm run acceptance` | Production build on `127.0.0.1:4000`, for manual tests.         |
| `npm test`           | Unit and component tests.                                       |
| `npm run test:e2e`   | Playwright. Run it for login, session, page, or header changes. |
| `npm run ci`         | format:check, lint, typecheck, test, build.                     |

All commands and the test setup: [docs/development.md](docs/development.md).

## Rules that must not break

- **Migrations.** Never edit, reorder, or remove a released migration, or a comment inside its SQL. Append a new one. A table rebuild must set `disableForeignKeys`. See [data-model.md](docs/server/data-model.md).
- **Visibility.** Never return raw tag or file rows from a route. Read them through the visibility functions. Library routes go behind `libraryScope`, and writes need `requireCapability`. See [auth.md](docs/server/auth.md).
- **Library roots.** Creating a library and changing `rootPath` need `requireAdmin`. Every rejected path gets the same error.
- **LLM API key.** It is write-only. It must never go into job options, job status, or logs.
- **App setup.** `createApp()` has no `listen` and no file I/O.
- **Automations.** An automation does not give the rights of its creator to the person who runs it.
- **Client security.** `login.html` stays self-contained. Links load only addresses that `isSafeHref` allows.

## Code and docs

- Do not write comments in the code. Put the reason, rule, or warning in the document of that area. Tool directives (such as `eslint-disable` and `svelte-ignore`) and license notices stay.
- Update the document in the same change as the code. Each fact has one home. Link to it; do not copy it.
- Add a `CHANGELOG.md` entry under `## [Unreleased]` for each user-visible change.

## Documentation

### User reference

| Document                            | Read it for         |
| ----------------------------------- | ------------------- |
| [search.md](docs/search.md)         | The query language. |
| [tag-export.md](docs/tag-export.md) | The export format.  |

### Server

| Document                                           | Read it before you change                            |
| -------------------------------------------------- | ---------------------------------------------------- |
| [architecture.md](docs/server/architecture.md)     | Startup, config, middleware, errors, server tests.   |
| [data-model.md](docs/server/data-model.md)         | Files, locations, groups, sets, merge, migrations.   |
| [api.md](docs/server/api.md)                       | Any route.                                           |
| [auth.md](docs/server/auth.md)                     | Sessions, invitations, roles, library roots.         |
| [tags.md](docs/server/tags.md)                     | Tags, values, colors, wiki links, exemplars, export. |
| [search.md](docs/server/search.md)                 | The query compiler, folder queries, set collapsing.  |
| [jobs.md](docs/server/jobs.md)                     | Jobs, selections, automations, scan, JSON import.    |
| [llm-jobs.md](docs/server/llm-jobs.md)             | LLM settings, the `llm` and `decision` jobs.         |
| [similar-images.md](docs/server/similar-images.md) | Fingerprints, candidates, merge undo.                |
| [previews.md](docs/server/previews.md)             | Previews and file content.                           |

### Client

| Document                                           | Read it before you change                              |
| -------------------------------------------------- | ------------------------------------------------------ |
| [architecture.md](docs/client/architecture.md)     | Entry points, router, API calls, state, styles, tests. |
| [browse.md](docs/client/browse.md)                 | Grid, folders, sets, viewer, file page.                |
| [selection.md](docs/client/selection.md)           | Selection, window sync, context menu.                  |
| [tagging.md](docs/client/tagging.md)               | Tag page, quick apply, suggestions.                    |
| [tag-management.md](docs/client/tag-management.md) | Manage tags, tag page, tag graph, wiki editor.         |
| [jobs.md](docs/client/jobs.md)                     | Job forms, job details, rapid review.                  |
