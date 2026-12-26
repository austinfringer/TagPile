# Auth and permissions

## Purpose

Who can sign in, what a session is, and what each user can read and change. For the request and reply of each route, see [api.md](api.md).

## Files

| Path (`server/src/`)                                               | Holds                                               |
| ------------------------------------------------------------------ | --------------------------------------------------- |
| `routes/auth.ts`                                                   | Login, refresh, logout, password, `authMiddleware`. |
| `routes/invitations.ts`, `invitationRedemption.ts`                 | Invitations.                                        |
| `routes/users.ts`                                                  | Admin user list and removal.                        |
| `routes/libraryScope.ts`                                           | `libraryScope`, `requireCapability`.                |
| `routes/libraries.ts`                                              | Libraries and root path checks.                     |
| `routes/jobPermissions.ts`                                         | Who can start a job (see [jobs.md](jobs.md)).       |
| `db/auth_operations.ts`, `db/invitation_operations.ts`             | Users, refresh tokens, invitations.                 |
| `firstTimeSetup.ts`, `rateLimit.ts`, `validation.ts`, `helpers.ts` | Setup code, rate limits, input rules, token hashes. |

## Concepts

### Sessions

| Cookie         | Holds                                                                          |
| -------------- | ------------------------------------------------------------------------------ |
| `jwt`          | An HS256 JWT with `userId`. It expires after 15 minutes.                       |
| `refreshToken` | A random token. It expires 7 days after it is issued. The server keeps a hash. |

Both cookies are `HttpOnly` and `SameSite=Strict`, and `Secure` when `COOKIE_SECURE` is on.

`authMiddleware` rejects a request when the JWT is not valid, the user is gone, or the JWT was issued before the user row last changed (`users.updated_at`, compared in whole seconds), for example after a password change. The client then refreshes, which fails when the change also revoked the session.

### Refresh and rotation

Each refresh revokes the old refresh token and issues a new one in one transaction, so the 7 days start again. The new row names the old one in `replaces`.

A rotated token that comes back within 30 seconds is a race between two tabs: the request fails and nothing else happens. After 30 seconds it means that someone copied the token, so the server revokes every session of that user. A token revoked by logout (not rotated) does not cause this.

A revoked token stays in the table until it expires, so that reuse is still detected. Expired rows go at startup and at each login.

### Passwords

- bcrypt, cost 10.
- At least 8 characters (Unicode code points) and at most 72 UTF-8 bytes, because bcrypt reads only 72 bytes.
- A login for an unknown username compares against a dummy hash, so the reply time does not show which usernames exist.
- A password change ends every session of the user and starts a new one for this client.

Usernames have only letters, digits, and `_`.

### Token hashes

Refresh tokens and invitation codes are random values with high entropy, so the server stores an unsalted SHA-256 (`simpleTokenHash`) and can look a row up by it. Do not use this for passwords.

### Rate limits

`RateLimiter` counts failures for each key in a fixed window of 15 minutes. It is in memory, so a restart clears it.

| Action                  | Limit                                          |
| ----------------------- | ---------------------------------------------- |
| Login                   | 10 per username (any case), 50 per IP address. |
| Password change         | 10 per user.                                   |
| Invitation code (`401`) | 10 per IP address.                             |

Login and password change count an attempt before the slow bcrypt check, so parallel requests cannot pass the limit. A success resets the user count and takes back one from the IP count (`undo`). Behind a reverse proxy, set `TRUST_PROXY`, else every client has the address of the proxy.

### Invitations

There is no public signup. An admin makes a code, which gives the admin flag (or not) and roles in libraries. Only the reply that creates it shows the code. It works one time and expires (24 hours by default, 30 days at most).

Redemption checks the code, hashes the password outside the transaction (bcrypt is slow), then checks again inside the transaction, because another request can use the code meanwhile. It creates the user, marks the invitation used, and adds the roles. It does not start a session.

### First-time setup

With no users, each start revokes the setup codes of earlier starts and prints one new admin code, valid for 1 hour. The server cannot print a stored code again, because it stores only the hash.

### Removing a user

Sessions and library memberships go. Invitations and jobs keep their rows with a null user. An admin cannot remove their own account.

### Admins, roles, and capabilities

A global admin (`users.is_admin`) manages users, invitations, settings, and library creation. The admin flag gives no access to the files of a library.

A member has one role in a library:

| Role     | `can_read` | `can_create_tag` | `can_tag_files` | `can_manage_library` |
| -------- | ---------- | ---------------- | --------------- | -------------------- |
| `owner`  | yes        | yes              | yes             | yes                  |
| `editor` | yes        | yes              | yes             | no                   |
| `viewer` | yes        | no               | no              | no                   |

`libraryScope` gives a caller who is not a member the same `404` as for a library that does not exist. `requireCapability` gives `403`. The routes outside a library (files, content, previews) show only data of the libraries where the caller has `can_read`; any other id is a `404`. There are no routes that change membership after an invitation. For file visibility in the database layer, see [data-model.md](data-model.md).

The absolute root path of a library shows only to admins and to members with `can_manage_library`.

### Library roots

The operator decides which directories the server can read (`LIBRARY_ROOTS`). Creating a library and changing `rootPath` need an admin. `validateRootPath` (`routes/libraries.ts`) resolves symbolic links, then accepts only an existing directory that:

- is in one of the roots; and
- does not contain, and is not in, the directory of `DATABASE_PATH`, which holds password hashes and the JWT secret.

Libraries cannot overlap each other. With no roots set, nobody can create or move a library. For how file content is read from a library, see [previews.md](previews.md).

### Page auth

In production, only `/login` and `/assets/*` skip the `jwt` cookie check for pages. See [architecture.md](architecture.md#the-app).

## Rules

- Every rejected root path gets the same error, so a reply does not show what exists on the server.
- `validation.ts` and `passwordProblem` in `client/src/lib/api.ts` must agree.
- Put a new route after `authMiddleware` unless it must be public.
- A library route uses `requireCapability`, and checks that each id belongs to the library.

## How to extend

- A new capability needs a column in `roles` (a migration), the `Capability` type, `permissions` in `routes/libraries.ts`, and the client.
- A new job type needs an entry in `LIBRARY_JOBS`, else only an admin can start it. See [jobs.md](jobs.md).

## Tests

`routes/auth.test.ts`, `invitations.test.ts`, `invitationRedemption.test.ts`, `users.test.ts`, `libraries.test.ts`, `jobPermissions.test.ts`, `rateLimit.test.ts`, `firstTimeSetup.test.ts`. The end-to-end tests (`e2e/`) cover login and page auth: run them when a change touches login, sessions, pages, or security headers.
