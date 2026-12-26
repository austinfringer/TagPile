# TagPile

TagPile is a self-hosted web app to tag and find your files. You point it at directories on your server. It scans them, and you and the people you invite attach tags to the files. Then you search with a query language, for example `cat and not dog`, `rating:>7`, or `type:image size:>5MB`.

- **Libraries.** Each library is one directory with its own members, roles (owner, editor, viewer), and tags.
- **Rich tags.** Tags have aliases, parents, components, and typed values: text, numbers, references to other tags, and places in a file (a time range or an image region). Each tag has a wiki page.
- **Search.** Combine tags, values, and file information with `and`, `or`, and `not`. See [Search](docs/search.md).
- **Tags follow the content.** TagPile knows a file by the hash of its content. When you move or rename a file in the library, it keeps its tags. Copies with the same bytes are one file.
- **Similar images.** A job finds re-encoded and resized copies of a picture and joins them into one file.
- **Jobs.** Scan a library, import tags from JSON sidecar files, or let a language model tag your pictures.
- **One process.** A Node.js server with SQLite. No other database or service is necessary. Standalone builds for Linux, Windows, and macOS need no Node.js installation.

> **Status:** early development (0.x). The data model and the API can change between minor versions. Make a [backup](#backups) of the data directory before you upgrade.

## Install

### Standalone build

1. Download the zip for your system from the [releases page](https://github.com/austinfringer/TagPile/releases) and extract it.
2. Copy `.env.example` to `.env` in the same directory. Set `LIBRARY_ROOTS` (see [Library directories](#library-directories-library_roots)).
3. Run `start-tagpile.bat` (Windows), `start-tagpile.command` (macOS), or `./start-tagpile.sh` (Linux). The script also opens the app in your browser.
4. Do the [first-run steps](#first-run).

### From source

Requirements: Node.js 24 (`nvm use` reads `.nvmrc`) and npm 11 or later.

```sh
npm ci
cp .env.example .env    # then set LIBRARY_ROOTS and, if necessary, the TLS settings
npm run build
npm start               # serves the app on port 3000
```

### First run

On first start with an empty database, the server writes an invitation code to its log:

```
First time setup complete. Invitation code: 3f9c...
```

1. Open the app in a browser (`http://localhost:3000` by default).
2. On the login page, select **Have an invitation code? Redeem it**.
3. Enter a username, a password, and the invitation code. This account is the first admin.

The code is valid for one hour. If it expires before you use it, start the server again to get a new code. Each start cancels the code from the start before it, so only the newest code works.

Then:

1. Set `LIBRARY_ROOTS`, if you did not do it yet, and [create a library](#library-directories-library_roots).
2. [Scan the library](#library-scan) to add its files.
3. [Invite other people](#invitations).

## Pages

The bar on the left opens each section: **Browse**, **Tag**, **Manage tags**, **Libraries**, **Jobs**, **Settings**, and **Log out**. A click on a section goes back to the last place that you opened in it. When you have more than one library, **Browse**, **Tag**, and **Manage tags** have a **Library** list.

- **Browse** shows the files of a library as a grid or as folders. Type a [search](docs/search.md) in the search box. The box suggests tag names and other words as you type. Click a tag in the tag list to add it to the search. Shift-click a tag to exclude it. Set the sort order, the tile size, and the page size. Select files with a click, Ctrl-click, Shift-click, or Ctrl+A. Esc clears the selection. Windows of the same browser share the selection of a library. The count button at the right of the page controls shows the selected files and folders. Double-click a file to open the viewer, or a set to open the set.
- **Tag** applies tags. Select files or folders, then click a tag to apply it. For a folder, TagPile asks before it applies the tag to all files in the folder. Press the backtick key (`` ` ``) to open the quick apply bar. Type terms such as `cat`, `rating:5`, `note:"two words"`, or `cat:#orange`. The bar can create the tags that do not exist yet.
- **Manage tags** shows the tags as a tree, by category. A tag page has the tabs **Wiki**, **Aliases**, **Relationships**, and **Exemplars**, and a graph of the tags near it. Drag a tag onto another tag to make the other tag its parent or its component. A tag without its own color gets the color of its parent.
- **File page** shows the content of a file, its locations, its metadata, and its tags by category.
- **Viewer**: ← and → go to the previous and next file. Home and End go to the first and last file. `+`, `-`, and `0` zoom. Space plays a video. `[` and `]` show the other versions of a file. `I` shows information, `F` switches full screen, and Esc closes the viewer.
- **Libraries** lists your libraries. An admin creates a library here. Each library has **Export tags** and **Import tags** (see [Tag export and import](#tag-export-and-import)).
- **Jobs** lists the jobs and the automations. See [Jobs and automations](#jobs-and-automations).
- **Settings** changes your password. An admin also opens **User management** and sets the **LLM endpoint** here.

Right-click a tag, a file, or a folder for more actions. Examples are **Merge** for two or more selected files, and the **Automations** submenu. Ctrl+right-click opens the menu of the browser.

## Deploy

TagPile has two network modes. Choose one before other people use the server.

### HTTPS (recommended)

Give TagPile a certificate and its private key, in PEM format:

```sh
TLS_CERT_FILE=/etc/tagpile/cert.pem
TLS_KEY_FILE=/etc/tagpile/key.pem
```

When both are set, the server uses only HTTPS, marks the session cookies `Secure`, and sends `Strict-Transport-Security`. The certificate must be valid for the name that people type in the browser. You can get one from your own certificate authority, from Let's Encrypt, or from a tool such as `mkcert` for a home network. Start the server again after you renew the certificate.

### Plain HTTP on a trusted network

When the TLS settings are not set, TagPile speaks plain HTTP. Passwords and session cookies then cross the network unencrypted, and a person on the same network can read them. Use this mode only:

- on one computer, with `HOST=127.0.0.1`, or
- on a home or office network where you trust all devices.

The server writes a warning at startup when it speaks plain HTTP on an address other than loopback.

### Behind a reverse proxy

If a reverse proxy (for example Caddy or nginx) ends HTTPS in front of TagPile, keep the TLS settings unset and set:

```sh
HOST=127.0.0.1        # only the proxy can connect
COOKIE_SECURE=true    # the browser sees HTTPS
TRUST_PROXY=loopback  # read the client address from X-Forwarded-For
```

`TRUST_PROXY` is necessary for the login rate limit. Without it, all requests seem to come from the proxy.

### Backups

All data is in the directory of `DATABASE_PATH`. By default, this is `server/data/` in a source checkout, and `data/` next to the executable in a standalone build.

- `tagpile.sqlite`: users, libraries, files, tags, automations, settings, and the session secret. Back up this file.
- `previews.sqlite`: the preview cache. You can delete it at any time. TagPile makes the previews again.

Stop the server before you copy the files, or use `sqlite3 tagpile.sqlite ".backup backup.sqlite"` while it runs. Do not put this directory in a library root.

## Configuration

Set environment variables, or put them in a `.env` file. `npm run dev` and `npm start` read `.env` from the repository root. A standalone build reads `.env` from the directory of the executable. A variable that is already set in the environment wins over the `.env` file. See [`.env.example`](.env.example).

| Variable        | Default                 | Description                                                                                                                                                                                     |
| --------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`          | `3000`                  | Server port.                                                                                                                                                                                    |
| `HOST`          | `0.0.0.0`               | Address to listen on. `0.0.0.0` accepts connections from the network; `127.0.0.1` from this computer only.                                                                                      |
| `DATABASE_PATH` | `./data/tagpile.sqlite` | SQLite file, created on first run. From source, a relative path starts in the `server/` directory. `:memory:` gives a database that the server deletes when it stops.                           |
| `NODE_ENV`      | —                       | `production` serves the built client and checks the session before it serves a page. `npm start` and standalone builds set it.                                                                  |
| `LIBRARY_ROOTS` | — (empty)               | Directories that may hold libraries. See [Library directories](#library-directories-library_roots).                                                                                             |
| `TLS_CERT_FILE` | —                       | PEM certificate file. Set it together with `TLS_KEY_FILE` to serve HTTPS.                                                                                                                       |
| `TLS_KEY_FILE`  | —                       | PEM private key file.                                                                                                                                                                           |
| `COOKIE_SECURE` | `true` with TLS files   | `true` or `false`. Marks session cookies `Secure`. Set `true` behind a reverse proxy that ends HTTPS.                                                                                           |
| `TRUST_PROXY`   | `false`                 | `true`, a number of proxy hops, or addresses such as `loopback` or `10.0.0.0/8`. Use it only behind a reverse proxy.                                                                            |
| `JWT_SECRET`    | — (generated)           | Secret that signs session tokens. When unset, the server makes one on first start and keeps it in the database.                                                                                 |
| `FFMPEG_PATH`   | —                       | ffmpeg program for video previews. When unset, TagPile uses an `ffmpeg` next to the executable (standalone build), then the copy that `npm` installs (source install), then `ffmpeg` on `PATH`. |
| `OPEN_BROWSER`  | —                       | `1` or `true` opens the app in the default browser at startup. The `--open` argument does the same. The standalone start scripts set it.                                                        |

### Library directories (`LIBRARY_ROOTS`)

A library gives its members access to the files in one directory on the server. Only the person who operates the server decides which directories TagPile can use. The web UI cannot change this list.

`LIBRARY_ROOTS` is empty by default. While it is empty, no one can create a library. This is also true when the server listens only on `localhost`.

To permit libraries:

1. Open the `.env` file. For a standalone build, the `.env` file is in the same directory as the executable.
2. Set `LIBRARY_ROOTS` to the absolute paths of the directories that hold your files. Separate the paths with `:` on Linux and macOS, and with `;` on Windows.

   ```sh
   # Linux, macOS
   LIBRARY_ROOTS=/srv/media:/mnt/photos
   # Windows
   LIBRARY_ROOTS=D:\Media;E:\Photos
   ```

3. Start the server again. The server prints the list at startup.
4. Log in as an admin, open **Libraries**, and create the library. Its root path must be one of the listed directories or a directory below one. You become the owner of the library.
5. [Scan the library](#library-scan) to add the files.

To add a directory later, add it to `LIBRARY_ROOTS` and start the server again.

Rules that the server applies:

- Only an admin can create a library or change the root path of a library. A library owner who is not an admin can rename or delete the library.
- Two libraries cannot overlap: a library root cannot be in another library root.
- The server resolves symbolic links before it compares paths. A link in a listed directory that points outside of the list is rejected.
- The scan does not follow symbolic links. It counts them as skipped.
- A library root cannot contain the directory of `DATABASE_PATH`, and cannot be in it. That directory holds password hashes and the session secret.
- The server gives the same error for each rejected path. The error does not show if the path exists.
- The server checks the list when a library is created or moved. A library that exists stays available if you remove its directory from the list. Delete the library to remove access.

Keep the list small. An admin account can read all files below the listed directories. Do not list `/`, a home directory, or a directory that holds the `.env` file. For more protection, run TagPile as a dedicated OS user that can read only these directories.

## Accounts and sessions

### Roles

- An **admin** manages users, invitations, libraries, automations, and the LLM endpoint. The admin role does not give access to the files of a library. An admin who creates a library becomes its owner.
- In a library, an **owner** can read, create and change tags, tag files, and manage the library. An **editor** can do the same, but cannot manage the library. A **viewer** can only read.

### Invitations

TagPile has no public sign-up. An admin opens **Settings > User management** and creates an invitation:

1. Choose the global role: member or admin.
2. Choose when the invitation expires: 1 hour, 24 hours (the default), 7 days, or 30 days.
3. Choose a role in each library: none, viewer, editor, or owner.
4. Create the invitation and send the code to the person. TagPile shows the code one time only.

The person redeems the code on the login page and chooses a username and a password. **User management** also lists the invitations. **Revoke** cancels an invitation that is not used yet. At this time, you cannot change the library roles of a user after the invitation.

### Sessions and passwords

- A password has 8 or more characters and at most 72 bytes.
- Each login starts a session for that device. A session stays valid for 7 days after its last use.
- **Log out** in the left bar ends the session on this device.
- **Settings > Account** changes your password. This ends your sessions on all other devices.
- An admin can remove a user in **Settings > User management**. This ends all sessions of that user at once. An admin cannot remove their own account.
- After 10 failed logins for one username in 15 minutes, TagPile refuses logins for that username for the rest of the 15 minutes. One network address can have 50 failed logins in 15 minutes. Password changes and invitation codes have similar limits.

## Jobs and automations

A job does work on the files of one library, for example a scan. Jobs run one at a time. The **Jobs** page lists them. Open a job to see its counters and results. **Halt** stops a running job, and **Delete** removes it from the list. The server keeps the jobs in memory. After a restart, a job that was running shows as failed.

An **automation** is a saved job: the job type, its options, the library, and the directories that it works on. Only an admin makes automations. Open **Jobs > Automations**, then select **New automation**. In the form, **Run once** starts the job without saving it, and **Save** keeps the automation. The admin also chooses who can see the automation: only the admin, admins, library owners, library editors, or all library members.

A user who can see an automation can run it, if their library role permits that job type. Run it from **Jobs > Automations**. Or select files or folders, right-click, and use the **Automations** submenu. The submenu runs the automation on the selection or on the current folder.

### Library scan

The scan reads the library directory and adds each file that it finds. It computes a hash of the content of each file. A new path with known content joins the file that has that content. When the content at a known path changes, the path moves to the file of the new content, and that file gets a copy of the tags. The scan also counts the paths that are gone. Only a library owner can run a scan.

### JSON import

The JSON import reads sidecar files and applies tags from them. `photo.jpg.json` describes `photo.jpg`. `photo.json` describes each file next to it with the base name `photo`, but not other JSON files. For each JSON path, such as `author.name`, choose how the job uses the values:

- With **direct mode**, each value at the path is a tag name. The job applies that tag to the file. It can also create the tags that do not exist, under a parent and with a color that you choose.
- Without direct mode, each value at the path becomes a value on a tag that you choose.

### LLM job

The LLM job sends each picture to a language model, and the model chooses tags for it. An admin sets the endpoint in **Settings > LLM endpoint**: the base URL of an OpenAI-compatible API (for example `http://localhost:8080/v1` or `https://openrouter.ai/api/v1`), the model, an optional API key, a timeout, and the number of requests to send at the same time. **Test connection** lists the models of the endpoint. The server sends the requests, not the browser. TagPile keeps the API key in the database as plain text and never shows it again.

The model must accept images and tool calls. For llama.cpp, start `llama-server` with `--jinja` (tool calls) and `--mmproj` (images), and set the number of requests to its `--parallel` value.

The model gets each picture with its metadata and the tags that you choose for the run. Each tag can have a hint. A recursive entry adds the tags below the tag. In the automation form you also edit the prompt, choose the tools, edit each tool description, and set **Max turns** (1 to 20). With more than 1 turn, the job sends the tool results back and the model can call tools again.

- `add_tag` applies a tag of the library by name or alias, with an optional `text`, `number`, or `tag` value. The model can mark the tag as unsure.
- `get_tag` returns the data of the tags with a name or alias. It needs 2 or more turns.
- `recommend_tag` proposes a new tag with a description. The job page lists these under **Recommended tags**. **Import** creates the tag with the description as its wiki.

The job page lists the files with unsure results under **Files to review**. Only an admin can start an LLM job without an automation.

### Decision model

The Decision model job asks the [OpenRouter Decisions API](https://openrouter.ai) one yes-or-no question for each chosen tag and each picture. It applies a tag when the probability is at or above the apply threshold. A probability between the uncertain threshold and the apply threshold puts the file under **Files to review**. Set the endpoint, the model, and the two thresholds in **Settings > LLM endpoint**. The job uses the API key, the timeout, and the request limit of the LLM endpoint. Only an admin can start it without an automation.

### Similar images

The Similar images job finds copies of a picture: re-encoded files, re-exports, resized copies, and re-uploads. It does not find rotated or cropped pictures, or bursts of photos. It compares only PNG, JPEG, and WebP files. It compares two pictures only when their width-to-height ratios match within 2%. It never compares pictures from two libraries.

The job measures a distance between two pictures, from 0 (the same) to 7:

- **Merge at distance** (default 2): a picture at or below this distance joins the file of the picture that it matches.
- **Review up to distance** (default 6): a pair above the merge distance, up to this distance, becomes a candidate for review.

Clear **Merge automatically** to merge nothing. Then every match up to the review distance becomes a candidate, and you decide each one. The job never merges a pair that you marked as not similar.

To review candidates, open the job page and use **Candidates to review**. **Merge** joins the two files into one. **Not similar** keeps them apart, and the job does not propose the pair again.

**Rapid review** (the lightning button) shows one pair at a time, side by side. The smaller file is on the left.

| Key | Action                                                                          |
| --- | ------------------------------------------------------------------------------- |
| ←   | Merge the pair. The left picture becomes the cover.                             |
| →   | Merge the pair. The right picture becomes the cover.                            |
| ↓   | Not similar. The job does not propose the pair again.                           |
| ↑   | Skip. The pair stays for later.                                                 |
| Z   | Undo the last decision. You can undo up to 10 decisions.                        |
| `\` | Show the two pictures on top of each other. Bright colors show the differences. |
| Esc | Close.                                                                          |

The server keeps the undo data in memory. After a restart, you cannot undo a merge.

### Groups, merge, detach, and cover

All paths with the same content in a library belong to one file. A merge joins files with different content, so one file can have several **versions**. A file with more than one version is a **group**.

- A tile of a group shows `×N`, where N counts the versions. In the folder view, a file has one tile in each folder that holds it, also when the folder holds several of its paths. That tile shows `≈` when the file has more than one version.
- In search, a group is one file. See [Search](docs/search.md#groups).
- For a group, the viewer shows the strip **Versions of this file**.
- The **cover** is the path that shows the file in tiles, in search, and in the viewer. On a file page, **Locations** lists each version with its paths, size, and pixel size. **Make cover** makes a version the cover. **Detach** moves a version to a new file with a copy of the tags. The Similar images job does not propose that pair again.
- **Merge** in the right-click menu joins two or more selected files. The largest file keeps its cover. A merge keeps the tags, values, and exemplars of all the files.

### Sets

A **set** links files that are variants of one original, such as two edits of one picture. Each file keeps its own tags and can be in several sets. A set differs from a group: a group is one file with several versions.

- Select two or more files, right-click, and use the **Set** submenu.
- A set shows as one tile. A click selects its files. A double-click opens the set.
- The menu of a set has **Open set** and **Add files to this set**. In an open set, the menu also has **Remove files from this set**.

See [Search](docs/search.md#sets) for `set` terms.

## Tag export and import

**Export tags** on the **Libraries** page downloads the tags of a library as a JSON file. The file holds the tags, their aliases, colors, and wikis, and the relationships between tags. It does not hold the tags of files. **Import tags** reads such a file into a library. It matches each tag to a tag with the same name in the same place, creates the other tags, and removes nothing. An import of an export into its own library changes nothing. See [Tag export format](docs/tag-export.md) for the format and all the rules.

## Development

```sh
npm install
npm run dev
```

Open http://localhost:5173. For the commands, the tests, the project layout, and the rules for changes, see [AGENTS.md](AGENTS.md) and [docs/development.md](docs/development.md).

TagPile does not accept pull requests from other people at this time. You can report a bug or propose a feature in the [issue tracker](https://github.com/austinfringer/TagPile/issues).

## License

Copyright the TagPile contributors. TagPile is free software under the [GNU Affero General Public License v3.0 or later](LICENSE). If you run a changed version of TagPile for other people over a network, you must offer them its source code.
