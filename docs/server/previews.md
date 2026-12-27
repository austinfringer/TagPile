# Previews and content

How the server makes thumbnails, caches them, and serves file content. The routes are in [api.md](api.md).

## Files

| File                          | Holds                                              |
| ----------------------------- | -------------------------------------------------- |
| `services/previewService.ts`  | The cache and the scheduler                        |
| `services/previews/types.ts`  | The `PreviewGenerator` contract                    |
| `services/previews/image.ts`  | Image thumbnails and fingerprint pixels            |
| `services/previews/video.ts`  | Video thumbnails and hover strips                  |
| `services/previews/ffmpeg.ts` | The ffmpeg wrapper                                 |
| `routes/previews.ts`          | Preview routes                                     |
| `routes/content.ts`           | `findContent`: the readable copy of a file on disk |
| `routes/files.ts`             | Global file, location, and content routes          |

All paths are under `server/src/`.

## Cache

`previews.sqlite` is next to the main database (`:memory:` when that is in memory). It is separate so that thumbnail bytes do not grow or lock the main database. It is disposable and has no migrations.

- The key is the content hash. One preview serves every location and library with that content.
- Each preview is one thumbnail and optional named assets.
- A generator that returns `null`, or a file with no generator, gets an empty row, so the server does not try again. A thrown error is not cached.
- Increase `CACHE_VERSION` when the stored format changes. The server then empties the cache.
- The cache keeps the newest previews by creation time, up to `DEFAULT_PREVIEW_CACHE_BYTES` (2 GiB). The limit counts the bytes of thumbnails and assets, not the size of the database file. It must hold more than one batch request (`MAX_BATCH_PREVIEWS`), or the cleanup deletes previews that the same request made.
- `previews.size` holds the bytes of a preview and its assets. The cleanup reads only the `previews_age` index, so it does not read the thumbnail bytes. It trims after `TRIM_INTERVAL` generations and when no work waits.

## Scheduler

All generation goes through one scheduler that makes `concurrency` previews at the same time (2 by default). Keep it low: the host can be small.

- `requestPreviews` (the batch route) does not wait. It answers from the cache and reports the rest as pending. The client asks again.
- Each client has a stack. The newest request runs first, so the page on the screen comes first. The scheduler takes turns between clients.
- A stack holds `STACK_SIZE` hashes, which must hold one full batch. A push drops the oldest hashes, so a client does not need to cancel a request.
- `getPreviews` (single routes) waits. It uses a separate lane that runs first and drops nothing.
- A failed hash is reported as failed for 60 seconds. Then a request tries it again.

## Generators

A generator has a `kind`, a list of lowercase `extensions`, `generate(source)`, and optionally `fingerprintPixels(source)`.

| Kind    | Extensions                       | Thumbnail                                                                                       | Assets  |
| ------- | -------------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `image` | `png`, `jpg`, `jpeg`, `webp`     | The original, when it is PNG, JPEG, or WebP, at most 512 × 512 and 1 MiB; else a 256 × 256 WebP | none    |
| `video` | `VIDEO_EXTENSIONS` in `video.ts` | The first frame, 256 × 256 WebP                                                                 | `strip` |

- An image above `MAX_IMAGE_SOURCE_BYTES` gets no preview, so that one file cannot fill the memory.
- `strip` holds up to 10 square frames side by side in one WebP, for the hover animation. `info.frames` is the count. The first and last frames are some video frames inside the video.
- ffmpeg reads the video from disk, so the video is not loaded into memory. No ffprobe is necessary: `ffmpeg -i` prints the duration and frame rate (and exits with an error, which is normal).
- A missing ffmpeg binary is a setup error and is not cached. A video that ffmpeg cannot read has no preview.
- ffmpeg search order (`resolveFfmpegPath`): `FFMPEG_PATH`; a binary next to a standalone executable; `ffmpeg-static`; `ffmpeg` on `PATH`. A failed load of `ffmpeg-static` must not stop the server, because the standalone bundle does not have it.
- `fingerprintPixels` gives 32 × 32 grayscale pixels of the oriented image and its oriented size. Only `image` has it. See [similar-images.md](similar-images.md).

## Routes and visibility

A preview is keyed by content, but each route first checks that the caller can read a location with that content. So a preview does not cross a visibility boundary.

- `findContent` picks a present location in a readable library that is a regular file. For a file id: the cover, else the first by path. It resolves symbolic links, and the real path must stay inside the real library root.
- The single routes answer `204` when there is no preview. The batch route leaves the file out. The client shows its placeholder.
- An asset URL has `?v=<hash prefix>`, so the browser can keep it for a day (`Cache-Control: private, max-age=86400`). The route ignores `v`.

## Content

- A web-ready type (`WEB_READY_MIME`, `routes/files.ts`) goes out unchanged, with `Range` support. Video and audio types are containers that a browser can play; the browser decides whether it can decode them.
- Other content converts to PNG with sharp, else `415`.
- Every content reply has a sandbox `Content-Security-Policy`, so that a script in an SVG does not run, also when a user opens the URL.
- A file id does not name fixed bytes (the cover can change), so the reply has `Cache-Control: private, no-cache` and the content hash is the `ETag`.
- Every content reply has `X-Content-Type-Options: nosniff`.

## How to extend

- A new media kind: add a `PreviewGenerator` and register it in `createServices` (`services/index.ts`) and in the default list of `PreviewService`. Add no format or extension checks elsewhere: use `PreviewService.extensions`.
- A new file type in the viewer: add it to `WEB_READY_MIME`. For the client side, see [browse.md](../client/browse.md).
- Keep `VIDEO_EXTENSIONS` in step with the list in `client/src/lib/browse/viewers.ts`.

## Tests

`services/previewService.test.ts`, `services/previews/*.test.ts` (the video test runs ffmpeg), `routes/previews.test.ts`, `routes/files.test.ts`.
