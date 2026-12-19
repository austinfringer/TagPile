# T01-04: Fingerprint pixels in the image generator

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-02
- **Size:** M

## Goal

Let a preview generator supply the 32×32 grayscale pixels of a file for the pHash, and let `PreviewService` find the right generator by extension. The job then supports each media kind that a generator supports, without format checks in the job.

## Context

- `server/src/services/previews/types.ts`: `PreviewGenerator { kind, extensions, generate(source) }`, `PreviewSource { path, extension, size }`.
- `server/src/services/previews/image.ts`: `ImagePreviews`, `IMAGE_EXTENSIONS` (`png`, `jpg`, `jpeg`, `webp`), `MAX_IMAGE_SOURCE_BYTES` (256 MB). `generate` reads the whole file into a buffer; the new method must not do that.
- `server/src/services/previewService.ts`: `PreviewService` keeps `private generators = new Map<string, PreviewGenerator>()` keyed by lowercase extension.
- `server/src/services/fingerprint/phash.ts` (T01-02): `PHASH_INPUT_SIZE = 32`.
- AGENTS.md: "PreviewService is the cache, queue, and dispatcher only; it knows no media format." Do not add format checks to the service.
- Width and height must be the **oriented** size (after EXIF rotation). sharp's `metadata()` gives `autoOrient: { width, height }` (see `loadDecisionImage` in `server/src/JobModules/decision.ts`).

## Steps

1. In `types.ts`, add:

   ```ts
   export type FingerprintPixels = { pixels: Uint8Array; width: number; height: number };
   ```

   and an optional method on `PreviewGenerator`:

   ```ts
   /** 32×32 grayscale pixels (row-major) of the oriented image, and its oriented size, for the
    *  perceptual hash. Null when the file has none. Leave it out when the kind has no hash. */
   fingerprintPixels?(source: PreviewSource): Promise<FingerprintPixels | null>;
   ```

2. In `image.ts`, implement `fingerprintPixels` on `ImagePreviews`:
   - Return null when `source.size > MAX_IMAGE_SOURCE_BYTES`.
   - `const image = sharp(source.path)`; read `metadata()`; oriented size from `autoOrient`, or `width`/`height`.
   - `sharp(source.path).rotate().resize(PHASH_INPUT_SIZE, PHASH_INPUT_SIZE, { fit: 'fill' }).grayscale().raw().toBuffer()`. Return a `Uint8Array` of length 1024. If the buffer has more than one channel, throw an `Error`.
3. In `previewService.ts`, add:

   ```ts
   /** True when a generator for this extension can give fingerprint pixels. */
   canFingerprint(extension: string | null): boolean;
   /** The fingerprint pixels of a file, or null when no generator supports its extension. */
   fingerprintPixels(source: PreviewSource): Promise<FingerprintPixels | null>;
   ```

   Look up the generator with the lowercase extension. Do not cache the result and do not use the preview queue.

## Acceptance criteria

- [ ] `ImagePreviews.fingerprintPixels` gives 1024 bytes and the oriented size for PNG, JPEG, and WebP files.
- [ ] A JPEG with EXIF orientation 6 (rotated 90°) gives swapped width and height.
- [ ] `PreviewService.canFingerprint('mp4')` is false (the video generator has no method). `canFingerprint('PNG')` is true.
- [ ] `fingerprintPixels` for an extension with no generator returns null.

## Tests

- `server/src/services/previews/image.test.ts` (new): write test images to a temp directory (`mkdtemp` in `os.tmpdir()`), made with sharp. Cover the formats, the orientation case (`sharp(...).withMetadata({ orientation: 6 })`), and the size limit (stub `size` above the limit).
- `server/src/services/previewService.test.ts`: `canFingerprint` and `fingerprintPixels` dispatch with a fake generator.

## Verification

- `npm test -w server -- previews`, then `npm run ci`.

## Out of scope

- A video implementation. The hash itself (T01-02). The job (T01-12).
