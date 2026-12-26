# Server architecture

## Purpose

The server is one Node process: Express 5 over SQLite (better-sqlite3). It serves the API and, in production, the built client. This page covers startup, the app, configuration, services, and errors. For sessions and permissions, see [auth.md](auth.md). For routes, see [api.md](api.md).

## Files

| Path (`server/src/`) | Holds                                                               |
| -------------------- | ------------------------------------------------------------------- |
| `index.ts`           | The entry point: environment, databases, HTTP or HTTPS, shutdown.   |
| `app.ts`             | `createApp()`: middleware, router order, static files, errors.      |
| `config.ts`          | `loadConfig()`: environment variables.                              |
| `services/index.ts`  | `createServices()`: job manager, preview service, LLM client.       |
| `routes/`            | Express routers. `routes/util.ts` holds the shared request helpers. |
| `db/`                | Data operations and migrations. See [data-model.md](data-model.md). |
| `test/`              | Shared test helpers.                                                |

## Concepts

### Startup

`index.ts` does these steps in order:

1. Load the configuration.
2. Open the database and run the migrations.
3. Delete expired refresh tokens, and mark interrupted job rows as failed.
4. Run `PRAGMA optimize` on all tables.
5. Set the JWT secret. `JWT_SECRET` wins. Else the server makes a secret on the first start and keeps it in `meta`, so a deleted database ends every session.
6. Open `previews.sqlite` next to the database (in memory when the database is `:memory:`). It has no migrations: `PreviewService` makes its table.
7. Run the [first-time setup](auth.md#first-time-setup).
8. Warn when `LIBRARY_ROOTS` is empty or a root does not exist.
9. Create the services and the app, then listen.

On `SIGINT` or `SIGTERM`, the server closes the listener, runs `PRAGMA optimize`, and closes both databases.

The server uses HTTPS when both TLS files are set. Else it uses HTTP, which is safe only on loopback or a trusted network. It warns when it serves HTTP on another address.

### Standalone build

In a standalone build (Node single executable application), `index.ts`:

- reads `.env` from the directory of the executable;
- sets `NODE_ENV=production` and `DATABASE_PATH=<exe dir>/data/tagpile.sqlite` when they are not set;
- serves the client from the embedded assets, or from `client/` next to the executable when that directory exists.

The version is the build constant `__TAGPILE_VERSION__`, else the `version` of `server/package.json`. `OPEN_BROWSER=1` or `true`, or the `--open` argument, opens the app in a browser. `index.ts` reads these itself.

### The app

`createApp()` takes the database, version, configuration, services, and the client files (a directory or embedded assets). It throws when `config.jwtSecret` is empty. It mounts, in order:

1. Security headers on every response (`SECURITY_HEADERS`), plus `Strict-Transport-Security` with TLS. The client loads all scripts and styles from `/assets`, and previews are `data:` URLs, so the policy allows no more. A route can replace a header; the file content route does.
2. The JSON body parser (100 kB). It skips the tag import path (`TAG_IMPORT_PATH`), which parses its own 50 MB body after the auth and capability checks.
3. The public routes: login, refresh, logout, health, invitation redemption.
4. `authMiddleware`, then the protected routers. The library routers are under `/api/libraries/:libraryId` behind `libraryScope`.
5. A JSON `404` for any other `/api` path.
6. The client, in production. `/assets` is public: it is compiled code with no data. `/login` and `/login.html` are public. Every other path needs a valid `jwt` cookie, else the server redirects to `/login`, so the app shell never reaches a visitor with no session.
7. The error handler. For a request body that the JSON parser rejects, it answers with the `4xx` status of the parser (see [api.md](api.md)). A path parameter that the router cannot decode gets `400`. For any other error, it logs the error and answers `500 { error: 'Internal server error' }`.

Outside production there is no client and no page gate; Vite serves the client.

### Configuration

The [README](../../README.md) lists the variables for operators. `loadConfig()` fails at startup on a bad `PORT`, a relative entry in `LIBRARY_ROOTS`, a bad `COOKIE_SECURE`, or only one of the two TLS files. `TRUST_PROXY` takes `true`, `false`, a hop count, or a list in the Express `trust proxy` format. `COOKIE_SECURE` defaults to on with TLS.

### Services

`createServices(db, previewsDb, { fetch, ffmpegPath })` makes the LLM client ([llm-jobs.md](llm-jobs.md)), the preview service ([previews.md](previews.md)), and the job manager with its modules ([jobs.md](jobs.md)). The preview cache has its own database, so thumbnail bytes do not grow or lock the main file.

### Database

`openDatabase` creates the directory, and sets WAL mode and foreign keys. Keep `optimizeDatabase()` (`PRAGMA optimize`) after open, before close, and after each job: without statistics SQLite can pick a slow index. For migrations, see [data-model.md](data-model.md).

### Errors and request helpers

The database layer throws `ValidationError`, `NotFoundError`, or `ConflictError` (`db/errors.ts`), and search throws `SearchSyntaxError`. `sendError(res, err, extra)` (`routes/util.ts`) maps them to `400`, `404`, and `409` (a SQLite unique violation is also `409`). It throws any other error again, so the error handler answers `500`.

`routes/util.ts` also has:

- `userIdOf(req)`, `requireAdmin(db, req, res)`;
- `parseId`, `isPositiveInt`;
- `parseQueryInt(raw, fallback, max)`: a missing value gives `fallback`, a larger value gives `max`, a bad value gives `null`;
- `parseQueryString`: a missing value gives `''`, a repeated or nested parameter gives `null`.

## Rules

- `createApp()` has no side effects: no `listen`, no file I/O. Only `index.ts` starts the server.
- Add a new environment variable to `loadConfig()`, `.env.example`, and the README table.
- `scripts/build-standalone.mjs` replaces the exact line `NODE_ENV=development` in `.env.example`. Do not change that line.
- Server imports use explicit `.ts` extensions.

## How to extend

To add a library route:

1. Add it to a router in `routes/`, or mount a new router in the `/api/libraries/:libraryId` chain in `app.ts`.
2. Use `requireCapability` for the permission and `scopeOf(res)` for the library. See [auth.md](auth.md).
3. Check that each file and tag id belongs to the library.
4. Reply to errors with `sendError`.
5. Add the route to [api.md](api.md).

## Tests

- Vitest, with `*.test.ts` next to the code. HTTP tests use `supertest` with no real port.
- `test/helpers.ts`:
  - `createTestDb()`: an in-memory database with all migrations.
  - `createTestApp(db, services)`: an app with real services and an in-memory preview database.
  - `createTestUser`, `loginTestUser` (returns the `Cookie` header).
  - `seedFile`, `seedLocation`, `seedOrphanFile`: seed with these, not with raw SQL.
  - `namesFrom(first)`: migration names for upgrade tests. A list by hand breaks when a migration is added.
- `test/fakeFs.ts`: an in-memory file system for scan tests. Like `lstat`, it reports a symbolic link and does not follow it.
- Test the auth middleware on a protected route such as `GET /api/auth/me`.
