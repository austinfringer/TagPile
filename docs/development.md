# Development

How to build, test, and release TagPile. For the design of each subsystem, see the [documentation map](../AGENTS.md#documentation).

## Setup

- npm workspaces: `client/`, `server/`, `e2e/`.
- Node 24 (`.nvmrc`). If the shell has an older Node, run `source ~/.nvm/nvm.sh && nvm use`.
- `npm install` installs all workspaces and the Git hooks.

## Commands

| Command                    | What it does                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `npm run dev`              | Server on :3000 (tsx watch), client on :5173 (Vite, proxies `/api`).                |
| `npm run build`            | Client to `client/dist`, server to `server/dist`.                                   |
| `npm start`                | The built server in production mode. It serves the client too.                      |
| `npm run acceptance`       | Build, then production server on `127.0.0.1:4000`, `server/data/acceptance.sqlite`. |
| `npm run build:standalone` | Standalone zips for four targets in `dist/`. `-- --target=host` makes one.          |
| `npm test`                 | Unit and component tests (Vitest). `test:watch` watches the server tests.           |
| `npm run test:e2e`         | Build, then Playwright against the real server.                                     |
| `npm run typecheck`        | `svelte-check` and `tsc`.                                                           |
| `npm run lint`             | ESLint (`lint:fix` corrects).                                                       |
| `npm run format`           | Prettier (`format:check` only checks).                                              |
| `npm run ci`               | format:check, lint, typecheck, test, build. GitHub Actions runs the same.           |
| `npm run clean`            | Remove the build output.                                                            |

Workspace commands work too (`npm run test -w server`). Husky hooks: pre-commit runs `lint-staged` (ESLint `--fix`, Prettier); pre-push runs typecheck, test, and build.

In `package.json` scripts, set environment variables with `scripts/with-env.mjs`, not with `KEY=value command`. The POSIX form does not work on Windows:

```sh
node scripts/with-env.mjs KEY=value OTHER=value -- command arg...
```

## Testing

- Vitest, with `*.test.ts` next to the code.
- For the server test helpers, see [server/architecture.md](server/architecture.md). For component tests, see [client/architecture.md](client/architecture.md).
- Manual tests: use `npm run acceptance`, not `npm run dev`. `dev` has no page auth gate, because the gate registers only when `NODE_ENV=production`. The console prints the first-run invitation code.

### End-to-end tests

`e2e/tests/` is not part of `npm run ci`. Run it when a change touches login, sessions, pages, or security headers. Run `npx playwright install chromium` in `e2e/` one time.

- `e2e/playwright.config.ts` makes a new database and library root for each run. Workers load the file again, so they reuse the directory of the first load. It resolves the root with `realpathSync`, because `validateRootPath` resolves links and macOS has a link in front of `tmpdir()`.
- `e2e/global-setup.ts` puts `TEST_USER` into the database. There is no public sign-up.
- `first-time-setup.spec.ts` starts its own server on an empty database, because the shared database already has a user.
- The specs run in parallel on one database. Library roots cannot overlap, so a spec reuses a library that another spec made on the same root. A spec that makes sets uses its own files, because a set hides its files.

## Dependencies

- npm 11 runs install scripts only for the packages in `allowScripts` (root `package.json`). For a dependency with native or postinstall steps, run `npm install-scripts approve <pkg>` and commit the change.
- Use versions that were published at least one week ago (`npm view <pkg> time`). `.github/dependabot.yml` follows this rule.

## Standalone builds

`scripts/build-standalone.mjs` builds the client, bundles the server into one CommonJS file with esbuild, makes a Node single-executable blob, and packages it for each target.

- The script replaces the exact line `NODE_ENV=development` in `.env.example`. Do not change that line.
- A downloaded file (Node release, npm tarball) must match its published digest, also when it comes from the cache. Else the script deletes it and stops.
- The bundle defines `import.meta.url` as `file:///sea/index.js`.
- A native package comes from `node_modules` when npm installed it for the host. Else the script gets the registry tarball at the version and integrity in the lockfile.
- macOS targets need `codesign`, which only macOS has.

## Releases

1. Set the same `version` in the root and `server/` `package.json`.
2. Add a `## [X.Y.Z]` section to `CHANGELOG.md`. It becomes the release notes.
3. Push a `vX.Y.Z` tag. `.github/workflows/release.yml` makes a draft release with the zips and `SHA256SUMS.txt`.
4. Publish the draft by hand.

Add a `CHANGELOG.md` entry under `## [Unreleased]` for each user-visible change.

## Planning tickets

For large work, write a plan and tickets in `tickets/` before you change code:

```
tickets/<NN>-<slug>/PLAN.md               the sub-plan
tickets/<NN>-<slug>/T<NN>-<MM>-<slug>.md  one ticket (MM = order in the sub-plan)
```

- `PLAN.md`: Goal; Dependencies and assumptions; Design (data model, migrations, signatures, routes with request, reply, errors, and permissions, UI, files); Risks and open questions; Ticket list with dependencies; the documentation update that the last ticket adds.
- A ticket is for a smaller model that has not seen the plan, so it must stand alone: header (sub-plan, depends on, size), Goal, Context, Steps, Acceptance criteria, Tests, Verification, Out of scope.
- One ticket is one focused change that leaves `npm run ci` green. Size S is 1 to 2 files plus tests; M is 3 to 5. Split anything larger.
- Give exact file paths, function names, type signatures, and table and column names.
- Planning writes tickets only. It does not change source code.
