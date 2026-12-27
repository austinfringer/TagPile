# Changelog

All important changes to TagPile are in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). TagPile uses [Semantic Versioning](https://semver.org/). While the version is 0.x, a minor release can contain changes that are not compatible with the previous release.

## [Unreleased]

### Added

- A **Library** list on the Browse, Tag, and Manage tags pages, when you have more than one library. The browser keeps the choice.
- One tag browser for the Browse, Tag, and Manage tags pages. A category path box above the search narrows the list to a category and its descendants; type `/` to step into a child category, or `/` alone for the full tree. The search looks in the category. Tags with children fold open and closed, and categories show as headings.
- With no category and no search, the browser ranks the most used tags: in the selection, folder, or search results on the Browse and Tag pages, and in the library on the Manage tags page.
- Each tag shows its total file count and, in parentheses, its count in the current selection or view (`POST /tag-counts`).
- Tag colors cascade: a tag with no color of its own shows the color of its parent, up the parent chain. A change to a parent color shows on all inheriting tags. Each color picker (the tag view, the Edit tag dialog, and Quick tag) has an "Inherit" option, and a new Quick tag inherits by default. A tag that inherits and has no parent color shows the default blue (`#2563eb`).
- Tag exemplars: mark a file as an example or a non-example of a tag, with a description (from the tag context menu on a file, "Exemplar of…" on a file, or "Add examples…" and "Add non-examples…" on the Exemplars tab, which open the Browse view in a dialog). Migration `0006_tag_exemplars`.
- A rich wiki editor: format text with a toolbar or with markdown shortcuts, and type `[[` to link a tag or to create one. The wiki is still stored as markdown.
- The Wiki tab shows the exemplar previews of the tag as a footer.
- The LLM settings have "Max concurrent requests" (1 to 50, default 1). The LLM job sends up to this many requests at the same time.
- The LLM job has "Max turns" (1 to 20, default 1). With more than 1 turn, the job sends the tool results back to the model, and the model can call tools again for the same file.
- The `get_tag` tool of the LLM job finds a tag of the library by name or alias and returns its aliases, parents, children, relationships to other tags with their values, and wiki to the model. It needs 2 or more turns.
- The `add_tag` tool of the LLM job adds any tag of the library, not only a tag of the list. The tool has no list of tag names, and the job can run with no tags.
- The LLM job form has an editable description for each checked tool (`toolDescriptions`), and shows the tool JSON that the job sends. `GET /api/llm/tools` returns the default tool definitions.
- In the request log of the LLM job, a closed file shows the tags that the model added to it (from all its turns, each tag and value one time).
- With more than 1 turn, the LLM job tells the model in a message on the last turn that it is the final turn, so the model makes its `add_tag` and `recommend_tag` calls in that reply.
- The LLM job puts the details of each tag of the run (the data that `get_tag` gives) in the first message for each file. The tags come before the file metadata, so an endpoint with a prompt cache can use the cache.
- The `recommend_tag` tool of the LLM job records a recommended new tag with a description, which can mention tags as `[[tag name]]`. The job page lists the recommendations under "Recommended tags", each with an Import button that creates the tag with the description as its wiki. "Show only recommended tags" filters the request log.
- A `[[tag]]` link in a wiki links the two tags. The graph shows links as dotted lines, with an arrow to the linked tag, or no arrow when the tags link to each other. The graph of a tag includes the tags that link to it, and the relationship editor lists them under "Linked from". Removing the link from the wiki removes the relationship, unless the relationship also has a parent, component, or value.
- Tag export and import. On the Libraries page, **Export tags** saves all tags of a library as a JSON file: aliases, color, category, wiki, and the relationships with their values (parents, components, text, number, and tag values). It does not save file tags or exemplars. **Import tags** reads the file into a library. A tag with the same name in the same place merges; the import adds and never removes, and if one tag fails, no tag changes. See `docs/tag-export.md`.
- The Decision model job asks the OpenRouter Decisions API a yes/no question for each chosen tag and each image. It applies the tags at or above the apply threshold and lists the uncertain files under "Files to review". Settings > LLM endpoint has its endpoint, model, and thresholds.
- A tag entry of the LLM job and the Decision model job can be recursive: it also adds the tags below it.
- Quick apply on the Tag page: press `` ` `` and type terms such as `tag`, `tag:5`, `tag:"text"`, or `tag:#other` to tag the selection. Missing tags are created.
- The tags of a file (the Tag page inspector, the file page, and the viewer) show under their nearest category, with the full category path as the heading.
- The Browse and Tag pages remember their last query and folder.
- `sort:` commands also order the folders in the folder view, by total size or by time.
- Similar images: the Similar images job finds re-encoded, re-exported, resized, and re-uploaded copies of a picture. Files belong to one library and can hold near-match copies; the similar-images job merges them. A file has a cover location. Review candidates on the job page with Merge or Reject. The file page has a "Locations" section with Make cover and Detach. Tiles show a `×N` badge for a file with near-match copies and a `≈` badge in the folder view, and the viewer shows the versions of an image. New routes for merges, covers, and candidates are in `docs/api.md`. Migrations `0008_file_groups` and `0009_drop_legacy`.
- Windows of the same browser share the selection of a library. Set and tag changes in one window also show in the others.
- A button at the right of the page controls shows the selection count. A click shows the selected files and folders in place of the grid. The number in parentheses is the count of selected files and folders that are not in the view.
- The context menu of a set has "Open set" and "Add files to this set". The open set also has "Remove files from this set".

### Changed

- The file grid loads its pages much faster in a large library: with sets, with `sort:`, with filters, and on the last pages. `GET /files?sets=1&count=0` now gives `total: null` also when the library has sets. Migrations `0011_file_sort_keys` and `0012_location_filter_indexes`.
- The preview cache keeps up to 2 GiB of preview images, not 2000 previews. TagPile makes the cached previews again after the update.
- The Jobs page has two tabs: Queued jobs and Automations. New automation and Edit open a full-page dialog on the Automations tab, and each automation row has Edit and Delete buttons for admins. The `/automations/new` and `/automations/:id` pages are gone.
- The Manage tags page shows the selected tag in the center, with the tabs Wiki, Aliases, Relationships, and Exemplars. The relationship graph is a small card at the side; its expand button shows the full graph in a dialog. `/tags/:id` opens a tag on this page.
- JSON import: each direct JSON path has its own "Create if missing", parent, and color for created tags, so for example authors go under an "Author" tag. A created tag inherits its color by default. A saved job with the old job-wide options applies them to each direct path.
- JSON import does not write a value that the file already has for the tag (the same text or number), so a second run of the import adds no duplicate values. The job counts them as "Values already present".
- The Auto-tag job is now the LLM job (job type `llm`). The form has the prompt, a list of tools that the model can call, and the tags with hints; the per-tag value kind is gone. The `add_tag` tool (it replaces `apply_tag`) takes a tag name or an alias, an optional value with a value type (`text`, `number`, or `tag`), and an optional `unsure` flag. A repeated value is added again. The job page lists the files with unsure tags under "Files to review", marks unsure tags, and can hide the other tags. Migration `0007_llm_job_type` moves saved Auto-tag automations and jobs to the `llm` type.
- The LLM job page groups the request log by file. Each file shows its turns in order. Each turn shows what the job sent, then the reasoning, the output, and each tool call with its arguments, outcome, and result. The raw request and reply are under "Raw sent" and "Raw received". The job also reads reasoning from a `reasoning` field and from a `<think>` block in the reply.
- Migration `0005_inherited_tag_colors` clears the old Quick tag default color (`#2563eb`) so that those tags inherit. Other colors stay.
- The documentation is reorganized: the user guide is in `README.md` and `docs/search.md`, the API is in `docs/api.md`, and the developer guide is in `AGENTS.md`.

### Fixed

- The candidate list on the Similar images job page loads again after a merge, so it no longer shows pairs with a file that the merge removed.
- Quick apply rejects a number that is too large to store, before it creates tags.
- The file picker ("Add examples…") no longer changes the address of the page behind it, or the stored view mode, tile size, and page size of the Browse view.
- A failed **Delete Relationship** in the context menu now shows the error.
- The message after a merge on the Similar images job page now names the file that stayed.
- Quick apply no longer creates new tags when it rejects the apply for more than 50 tags and values.
- A file that returns to its path is no longer missing after the next scan.
- The server now logs an unexpected error from the redemption of an invitation.
- A file no longer keeps a cover that a save over moved to another file.
- A scan of a deleted folder no longer fails. It marks the files of the folder as missing.
- A merge undo is refused after one of the merged locations is detached or saved over. Before, it could leave a file with no locations.
- A merge undo no longer fails when a set of the merged files was deleted after the merge.
- A merge undo no longer fails when a tag of the merged files was deleted, or a file that was a candidate for one of them was merged away.
- A merge undo no longer fails when the user who added an exemplar was deleted after the merge.
- A merge undo no longer leaves a set with no files.
- The search box puts quotes around a suggested tag that has the name of file information, such as `size` or `type`.
- A request body that is too large or is not valid JSON now gets `413` or `400`, not `500`.
- The total of a folder that shows sets no longer changes from one page to the next.
- A folder preview no longer shows the same file two times when the folder holds two copies of it.
- A URL with a bad percent escape now gets `400`, not `500`.
- The Libraries page accepts a Windows root path, such as `D:\Media`.
- The Add Value dialog no longer offers **Anchor**, which it could not save.
- The tag page keeps unsaved alias and value edits when it reloads.
- The Edit tag dialog keeps unsaved alias and value edits when you save another change.
- The file page shows a file of any of your libraries. Before, a file outside the first library gave "File not found".

## [0.2.0] - 2026-12-10

### Added

- Browse page: a file grid with large previews, the same preview size and page size controls as the Tag page, and file type and sort controls. The browser keeps the view settings.
- Tag shortcuts on the Browse page: a click on a tag adds it to the search, and a shift-click excludes it.
- Full-screen file viewer for the selection or the page: zoom and pan for images, the web player for video and audio, a slideshow, a filmstrip, and a file information panel.
- Range selection with shift-click, Select page, and Ctrl+A on the Browse page.
- The file content route serves video and audio files that a browser can play.
- Automations (saved jobs with visibility levels), the automation page, the Automations submenu in the file context menu, toasts, file selections for the JSON import, and scans of more than one folder.
- Folder view on the Browse and Tag pages: a Folders toggle, folder tiles with file counts and previews, a path bar with autocomplete, the folder in the URL (`?path=`), pinned folder previews, and automations that run on a folder. Folder and selection routes are in `docs/api.md`.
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
- Tag search with a query language (see `docs/search.md`).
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
