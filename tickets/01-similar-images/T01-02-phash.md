# T01-02: pHash and distance functions

- **Sub-plan:** 01 Similar image detection
- **Depends on:** none
- **Size:** S

## Goal

Add pure functions that turn 32×32 grayscale pixels into a 64-bit perceptual hash (pHash), compute the Hamming distance between two hashes, and check that two images have the same aspect ratio.

## Context

- The hash finds re-encodes, re-exports, and resized copies of one image. Distance 0 to 2 is nearly always the same picture.
- The hash is stored as two unsigned 32-bit numbers, `hi` and `lo`, because better-sqlite3 returns a JavaScript number and a 64-bit value above 2^53 loses precision.
- Server source imports use explicit `.ts` extensions. TypeScript has `erasableSyntaxOnly`: no enums, no parameter properties.
- `sharp` is a server dependency. Use it only in the tests, to make test images.

## Steps

1. Create `server/src/services/fingerprint/phash.ts` with:

   ```ts
   export const FINGERPRINT_ALGO = 1;
   export const PHASH_INPUT_SIZE = 32;
   export type PHash = { hi: number; lo: number }; // unsigned 32-bit each
   /** pixels: PHASH_INPUT_SIZE * PHASH_INPUT_SIZE grayscale values (0–255), row-major. */
   export function phashFromPixels(pixels: Uint8Array): PHash;
   export function hammingDistance(a: PHash, b: PHash): number;
   export function popcount32(value: number): number;
   /** True when the aspect ratios differ by 2% or less of the larger ratio. */
   export function sameAspect(
     a: { width: number; height: number },
     b: { width: number; height: number },
   ): boolean;
   ```

2. `phashFromPixels`:
   1. Throw a `RangeError` when `pixels.length !== 1024`.
   2. Compute the 2-D DCT-II of the 32×32 values (a separable 1-D DCT on rows, then on columns). Precompute the cosine table one time at module load.
   3. Take the coefficients at row 0..7, column 0..7. Compute the median of these 64 values without (0,0). For an even count, use the mean of the two middle values.
   4. For `i = row * 8 + col`, bit `i` is 1 when the coefficient is greater than the median. Bits 0..31 go in `lo` (bit `i`), bits 32..63 go in `hi` (bit `i - 32`).
   5. Return both halves with `>>> 0`.
3. `popcount32`: the standard bit-twiddling count (no loop over 32 bits).
4. `hammingDistance`: `popcount32((a.hi ^ b.hi) >>> 0) + popcount32((a.lo ^ b.lo) >>> 0)`.
5. `sameAspect`: `Math.abs(ra - rb) / Math.max(ra, rb) <= 0.02` with `r = width / height`. Return false when a side is 0.

## Acceptance criteria

- [ ] The functions have the signatures above.
- [ ] The same pixels give the same hash.
- [ ] `hi` and `lo` are integers from 0 to 2^32 − 1.
- [ ] Re-encodes and resizes of one test image are within distance 2. Two unrelated test images are at distance 16 or more.

## Tests

- `server/src/services/fingerprint/phash.test.ts`:
  - `popcount32` of 0, 1, 0xffffffff, 0x80000000.
  - `hammingDistance` of equal hashes is 0; of complements is 64.
  - `sameAspect`: 1000×500 and 2000×1000 match; 1000×500 and 1000×560 do not; a side of 0 is false.
  - Wrong pixel count throws.
  - Make a synthetic image with sharp (for example a gradient with shapes, 800×600, from raw pixels). Encode it as PNG, JPEG quality 95, JPEG quality 60, WebP, and a 400×300 resize. For each: `sharp(buffer).resize(32, 32, { fit: 'fill' }).grayscale().raw().toBuffer()`, then `phashFromPixels`. All are within distance 2 of the PNG. A second, different synthetic image is at distance 16 or more.

## Verification

- `npm test -w server -- phash`, then `npm run ci`.

## Out of scope

- Reading files, the band index, the database.
