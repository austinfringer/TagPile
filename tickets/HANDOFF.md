# Handoff: 01 Similar image detection

Branch: `Similar-image-detection`. Baseline `npm run ci` passed before any change (2026-12-19).

## Phases

| Phase | Tickets      | Status      | Commit |
| ----- | ------------ | ----------- | ------ |
| A     | T01-01 to 05 | in progress |        |
| B     | T01-06 to 11 | todo        |        |
| C     | T01-12 to 14 | todo        |        |
| D     | T01-15 to 19 | todo        |        |
| E     | T01-20, 21   | todo        |        |

## Ticket log

- T01-01 done (Haiku). Migration 0008 + 4 tests in `db/index.test.ts`.
- T01-02 done (Sonnet). `services/fingerprint/phash.ts`; re-encodes at distance 0, unrelated at 28. Median over 63 AC values.
- T01-03 done (Haiku). `BandIndex`, checked against a full scan for distances 0 to 7.
- T01-04 done (Sonnet). `PreviewGenerator.fingerprintPixels`, `PreviewService.canFingerprint` and `fingerprintPixels`.
- T01-05 done (Haiku). `db/fingerprint_operations.ts`.
- T01-06 done (Sonnet). `db/merge_operations.ts` (resolve, copy, move); `inClause` exported. In the Phase B commit.

## Notes and deviations

- Ticket fixes before run: T01-06 (`inClause` is private; export it), T01-09 (check no-term path of `tagCountsForQuery`), T01-11 (comment wording: image from `entry.path`, tags to the primary).
- Three old upgrade tests listed every later migration by name and broke on `0008`. They now use `namesFrom(first)` from `test/helpers.ts`.
- Risk (T01-04): on a smooth gradient, a ±1 grey-level rounding difference in sharp changed 10 hash bits. Near-flat images have many DCT coefficients close to the median, so their hash is unstable. Test with real photos; consider skipping low-contrast images later.
