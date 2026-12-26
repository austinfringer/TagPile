# Client architecture

The client is a Vite and Svelte 5 app in `client/`. This document covers the entry points, routing, API calls, stored state, shared modules, and the pages that have no document of their own.

Other client documents: [Browse](browse.md), [Selection](selection.md), [Tagging](tagging.md), [Tag management](tag-management.md), [Jobs](jobs.md).

## Entry points

| HTML         | Script              | Root           | Purpose                                  |
| ------------ | ------------------- | -------------- | ---------------------------------------- |
| `index.html` | `src/main.ts`       | `App.svelte`   | The app shell. It needs a session.       |
| `login.html` | `src/login-main.ts` | `Login.svelte` | Login and invitation redeem. It is open. |

The build has two HTML entries so that the server can send the login page without a session check and gate every other page. See [auth](../server/auth.md). Keep `login.html` self-contained.

`main.ts` also calls `startWindowSync()` (see [Selection](selection.md#window-sync)).

In development, Vite serves the client on port 5173 and sends `/api` to the server on `PORT` (default 3000).

## Routing

`lib/router.svelte.ts` is a small `pushState` router. The server sends the same `index.html` for every app path. `App.svelte` chooses the page from `currentPath()`.

| Path                   | Page                                                   |
| ---------------------- | ------------------------------------------------------ |
| `/` and any other path | `BrowsePage` ([Browse](browse.md))                     |
| `/tag`                 | `TagPage` ([Tagging](tagging.md))                      |
| `/tags`, `/tags/:id`   | `ManageTagsPage` ([Tag management](tag-management.md)) |
| `/files/:id`           | `FileDetailPage` ([Browse](browse.md#file-page))       |
| `/jobs`, `/jobs/:id`   | `JobsPage`, `JobDetailPage` ([Jobs](jobs.md))          |
| `/libraries`           | `LibrariesPage`                                        |
| `/settings`            | `SettingsPage`                                         |
| `/settings/users`      | `UserManagementPage`                                   |

- `/tags` and `/tags/:id` render one page instance. The page reads the selected tag from the path. The job and file pages are keyed by id, so a new id makes a new instance.
- The path and the query string are separate state. Read a parameter with `queryParam`, and write it with `setQueryParam` or `navigate`. `setQueryParam` with `replace` adds no history entry.
- `goBack(fallback)` goes back only when the app made the current history entry. After a direct link or a reload it goes to `fallback`.
- `App.svelte` imports `lib/jobs`, which registers the job types.
- To add a protected page, add a route in `App.svelte` and an item in `lib/Ribbon.svelte` if it is a section.

The ribbon keeps the last path and query of each section in memory. A click on another section goes back to that place. A click on the active section goes to its start.

## API calls

All calls go through `lib/api.ts`. Each wrapper takes an injectable `fetch` as its last argument, for tests. The server contract is in [api.md](../server/api.md).

- On a `401`, the wrapper calls `POST /api/auth/refresh` one time and sends the request again. Request bodies are JSON strings, so a second send is safe.
- Concurrent callers share one refresh request. The server rotates the refresh token on each refresh, so a second refresh in parallel would fail.
- `login`, `redeem`, and `logout` do not refresh.
- A failed call throws `ApiError` with `status` and the parsed `body`. A batch failure also has `opIndex` and `fileId`.
- `passwordProblem` must apply the same rule as `validation.ts` on the server (see [auth](../server/auth.md)).

## Stored state

| Where          | Module or key             | Holds                                                 |
| -------------- | ------------------------- | ----------------------------------------------------- |
| URL            | `?path=`                  | The folder of the folder view.                        |
| `localStorage` | `tagpile.page.<key>`      | Query, view, and page of a page (`lib/pageState.ts`). |
| `localStorage` | `tagpile.viewMode`        | The last view mode (grid or folders).                 |
| `localStorage` | `tagpile.library`         | The [chosen library](#library-choice).                |
| `localStorage` | `tagpile.browse`          | Tile size and page size of the Browse view.           |
| Memory         | `lib/sessionState.ts`     | View state of a page until a reload.                  |
| Memory         | `lib/selection.svelte.ts` | The [selection](selection.md).                        |

The page keys in use are `browse` and `tag`. Storage can be absent or hold bad data, so every read and write catches errors and uses defaults.

## Library choice

The Browse, Tag, and Manage tags pages show one library. `lib/libraryChoice.svelte.ts` holds the choice of the user, and `pickLibrary` gives that library, else the first that the server returns. `lib/LibraryPicker.svelte` changes the choice; it shows only when the user has more than one library. A dialog or page with no library id uses the active library, else the chosen one (`resolveLibraryId`).

## Shared modules

Use these. Do not write new ones.

| Module                               | Use                                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------------------- |
| `lib/toast.svelte.ts`                | `showToast(message, kind, ms)`. At most 5 toasts show; each lasts 4 s by default.             |
| `lib/previews.svelte.ts`             | Thumbnails (see below).                                                                       |
| `lib/tagStore.svelte.ts`             | Known tags of the active library, by `tagId`. API wrappers fill it.                           |
| `lib/tagColors.ts`                   | Chip colors from a tag color (see below).                                                     |
| `lib/format.ts`                      | Bytes, dates, times, file values, extension labels.                                           |
| `lib/lists.ts`                       | Ordered lists with no repeats. `orderKeeper` keeps tile places stable when the order changes. |
| `lib/Icon.svelte`, `lib/icons.ts`    | Icons. The path data is from Heroicons (outline set, MIT license, heroicons.com).             |
| `lib/Tabs.svelte`                    | A tab row. The page draws the panel (see below).                                              |
| `lib/ConfirmationModal.svelte`       | Guards a destructive action: the user types 5 random digits.                                  |
| `lib/browse/BrowseFilesModal.svelte` | A file picker (see [Browse](browse.md#file-picker)).                                          |
| `lib/suggest/`                       | [Suggestion lists](#suggestion-lists).                                                        |

Tag and file ids are global row ids, so cached data must not pass from one library to another. `setActiveLibraryId` and `FileBrowser` call `clearTagStore()` when the library changes.

- `ConfirmationModal` stays open and shows the error when `onConfirm` throws. The parent closes it after success.
- `Tabs`: give the panel the id `{idPrefix}-panel`, the role `tabpanel`, and `aria-labelledby="{idPrefix}-tab-{active}"`.
- `TagChip` with a `tagId` is a context menu target (see [Selection](selection.md#menu-targets)).

### Tag colors

`tagColors.ts` computes three colors from one tag color. The fill is the color. The border is the color with its HSL lightness moved 20 points away from the middle (up for a dark color, down for a light one). The text is white on a dark fill, else the same hue and saturation at 12% lightness. A missing or invalid color uses the default. Only `#rgb` and `#rrggbb` (with or without `#`) parse.

### Previews

`lib/previews.svelte.ts` is the one client cache of thumbnails. The server side is in [previews](../server/previews.md).

- Call `ensurePreviews(ids)` in an `$effect` and return its result. The cleanup releases the ids, so the store stops asking for them. Nothing needs a cancel: the server queue has a limit and drops old work.
- Read `previewSource(id)` in a `$derived`. It gives `null` while the preview loads and when the file has none. Every caller keeps a placeholder for that. `previewPending(id)` separates the two cases.
- The store sends one request at a time, with at most 500 ids (the server limit).
- The calls of one render join one group. The newest render goes first, and ids in a render keep page order, so the server makes the top of the screen first.
- The store asks again for `pending` ids each second. A new id does not wait for that interval.
- A request that fails marks each of its ids as having no preview.
- `clearPreviews()` empties the cache (tests).

### Suggestion lists

An input with a suggestion list uses `SuggestionList` for the list and `handleSuggestionKey` (`lib/suggest/keys.ts`) for the keys. `TagSuggestionRow` draws a tag row; its styles come from `SuggestionList`.

- ArrowUp and ArrowDown move and wrap. Tab picks the highlighted row, else the first row. Shift+Tab moves the focus as usual. Enter picks the highlighted row; with no highlighted row the caller gets Enter. Escape closes the list.
- `count: 0` means that the list is closed. `active: -1` means that no row is highlighted.
- Set `stopPropagation` in a modal, so that Tab, Enter, and Escape do not also act on the modal.
- Point the `aria-controls` of the input at the list id, and `aria-activedescendant` at `optionId(listId, index)`.

## Other pages

- `LibrariesPage` creates, deletes, exports, and imports libraries and their tags ([tag export](../tag-export.md)). After an import it calls `notifyRelationshipChanged()`.
- `SettingsPage` changes the password of the user. For an admin it also shows `lib/settings/LlmSettingsForm.svelte` and a link to user management. The key field is write-only: empty keeps the saved key, and "clear" removes it.
- `UserManagementPage` removes users and creates and revokes invitations. It shows a new invitation code one time.
- `Login.svelte` switches between `LoginForm` and `InvitationForm`. A redeem also logs the user in. A bad code gets a general message; other server errors show as they are. A `429` on login gets a rate limit message.

## Rules

- Use Svelte 5 runes, not `export let` or stores. Runes work only in `.svelte` and `.svelte.ts` files. Import a `.svelte.ts` module with the `.svelte` extension (`'./lib/router.svelte'`).
- Styles: `<style lang="scss">` with `@use '../styles/variables' as *;` (the path depends on the file). `styles/_variables.scss` holds the colors, fonts, and spaces. `styles/main.scss` holds the global rules.
- Keep Tiptap out of the main bundle (see [Tag management](tag-management.md)).

## Tests

- Vitest with jsdom. `*.test.ts` files are next to the code.
- Component tests use `@testing-library/svelte` and must call `cleanup()` in `afterEach`, because Vitest globals are off.
- `vite.config.ts` sets `resolve.conditions: ['browser']` only when `VITEST` is set. Component tests need it, and the build must not get it.
- `src/test-setup.ts` gives `Range` empty measurements. jsdom has no layout, and the wiki editor measures text ranges to scroll to the cursor.
- For end-to-end tests, see [development](../development.md).
