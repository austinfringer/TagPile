# Changelog

All important changes to TagPile are in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). TagPile uses [Semantic Versioning](https://semver.org/). While the version is 0.x, a minor release can contain changes that are not compatible with the previous release.

## [Unreleased]

### Added

- One tag browser for the Browse, Tag, and Manage tags pages. A category path box above the search narrows the list to a category and its descendants; type `/` to step into a child category, or `/` alone for the full tree. The search looks in the category. Tags with children fold open and closed, and categories show as headings.
- With no category and no search, the browser ranks the most used tags: in the selection, folder, or search results on the Browse and Tag pages, and in the library on the Manage tags page.
- Each tag shows its total file count and, in parentheses, its count in the current selection or view (`POST /tag-counts`).
- Tag colors cascade: a tag with no color of its own shows the color of its parent, up the parent chain. A change to a parent color shows on all inheriting tags. Each color picker (the tag view, the Edit tag dialog, and Quick tag) has an "Inherit" option, and a new Quick tag inherits by default. A tag that inherits and has no parent color shows the default blue (`#2563eb`).
- Tag exemplars: mark a file as an example or a non-example of a tag, with a description (from the tag context menu on a file, "Exemplar of…" on a file, or "Add examples…" and "Add non-examples…" on the Exemplars tab, which open the Browse view in a dialog). Migration `0006_tag_exemplars`.
- A rich wiki editor: format text with a toolbar or with markdown shortcuts, and type `[[` to link a tag or to create one. The wiki is still stored as markdown.
- The Wiki tab shows the exemplar previews of the tag as a footer.
- The LLM settings have "Max concurrent requests" (1 to 10, default 1). The Single turn LLM job sends up to this many requests at the same time.
- A `[[tag]]` link in a wiki links the two tags. The graph shows links as dotted lines, with an arrow to the linked tag, or no arrow when the tags link to each other. The graph of a tag includes the tags that link to it, and the relationship editor lists them under "Linked from". Removing the link from the wiki removes the relationship, unless the relationship also has a parent, component, or value.

### Changed

- The Jobs page has two tabs: Queued jobs and Automations. New automation and Edit open a full-page dialog on the Automations tab, and each automation row has Edit and Delete buttons for admins. The `/automations/new` and `/automations/:id` pages are gone.
- The Manage tags page shows the selected tag in the center, with the tabs Wiki, Aliases, Relationships, and Exemplars. The relationship graph is a small card at the side; its expand button shows the full graph in a dialog. `/tags/:id` opens a tag on this page.
- JSON import: each direct JSON path has its own "Create if missing", parent, and color for created tags, so for example authors go under an "Author" tag. A created tag inherits its color by default. A saved job with the old job-wide options applies them to each direct path.
- JSON import does not write a value that the file already has for the tag (the same text or number), so a second run of the import adds no duplicate values. The job counts them as "Values already present".
- The Auto-tag job is now the Single turn LLM job (job type `single-turn-llm`). The form has the prompt, a list of tools that the model can call, and the tags with hints; the per-tag value kind is gone. The `add_tag` tool (it replaces `apply_tag`) takes a tag name or an alias, an optional value with a value type (`text`, `number`, or `tag`), and an optional `unsure` flag. A repeated value is added again. The job page lists the files with unsure tags under "Files to review", marks unsure tags, and can hide the other tags. Saved Auto-tag automations and jobs keep the old job type and do not run: create them again.
- Migration `0005_inherited_tag_colors` clears the old Quick tag default color (`#2563eb`) so that those tags inherit. Other colors stay.

## [0.2.0] - 2026-12-10

### Added

- Browse page: a file grid with large previews, the same preview size and page size controls as the Tag page, and file type and sort controls. The browser keeps the view settings.
- Tag shortcuts on the Browse page: a click on a tag adds it to the search, and a shift-click excludes it.
- Full-screen file viewer for the selection or the page: zoom and pan for images, the web player for video and audio, a slideshow, a filmstrip, and a file information panel.
- Range selection with shift-click, Select page, and Ctrl+A on the Browse page.
- The file content route serves video and audio files that a browser can play.
- Automations (saved jobs with visibility levels), the automation page, the Automations submenu in the file context menu, toasts, file selections for the JSON import, and scans of more than one folder.
- Folder view on the Browse and Tag pages: a Folders toggle, folder tiles with file counts and previews, a path bar with autocomplete, the folder in the URL (`?path=`), pinned folder previews, and automations that run on a folder. Folder and selection routes are in `docs/TagSearchAPI.md`.
- Auto-tag job: it sends each selected image (resized, with its metadata, its tags, and a list of tags) to an OpenAI-compatible LLM endpoint and applies the tags that the model returns through an `apply_tag` tool call. The job page shows each request and reply.
- Settings > LLM endpoint (admin only): endpoint URL, model, write-only API key, timeout, and a connection test.
- Video previews: a thumbnail and a frame strip for each video. TagPile uses the `ffmpeg-static` binary, `FFMPEG_PATH`, or `ffmpeg` on the `PATH`.
- File page (`/files/:id`, "View File" in the context menu): the content, the hash, the locations, and the tags with their values.
- A Delete button on the tag page.
- The viewer and the content route accept more formats: `apng`, `cur`, `jfif`, `pjpeg`, `pjp`, `3gp`, `3g2`, `mpg`, and `mpeg`.

### Changed

- The Jobs page no longer has the New-job panel. Job options use `selection` (the old `subpath` and `ignorePaths` still work).
- Auto-tag and JSON import select files from the database, so they skip files that no scan found yet.
- Previews generate in the background. The server makes 2 at a time, newest request first, and the client asks again for pending previews.
- The search controls on the Browse and Tag pages are in one bar. The folder view loads faster.

## [0.1.0] - 2026-11-24

The first public release.

### Added

- Libraries: one root directory each, with their own members, roles, and tag vocabulary. Admins choose the directories with `LIBRARY_ROOTS`.
- Library scan job: finds files, hashes them, and records when the content at a path changes. The scan does not follow symbolic links.
- JSON import job for tags and values.
- Tags with aliases, parents, components, typed values, and wiki pages. A Manage tags page with a tree and a graph view.
- Tag search with a query language (see `docs/tags.md`).
- Image previews, with a separate cache database.
- Accounts by invitation code. The first admin invitation is printed in the server log.
- Sessions with one refresh token for each device, logout, password change, and user removal by an admin.
- Login and invitation rate limits.
- A public health check at `GET /api/health`.
- Built-in HTTPS with your certificate and key files (`TLS_CERT_FILE`, `TLS_KEY_FILE`), or plain HTTP for a trusted network.
- Security headers on all responses, and a strict sandbox for file content.
- Standalone builds for Linux, Windows, and macOS.

[Unreleased]: https://github.com/austinfringer/TagPile/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/austinfringer/TagPile/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/austinfringer/TagPile/releases/tag/v0.1.0
