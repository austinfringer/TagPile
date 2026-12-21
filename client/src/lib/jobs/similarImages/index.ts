import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import SimilarImagesDetails from './SimilarImagesDetails.svelte';
import SimilarImagesOptions from './SimilarImagesOptions.svelte';

interface SimilarImagesJobOptions {
  libraryId?: unknown;
  autoMerge?: unknown;
  autoMergeDistance?: unknown;
  reviewDistance?: unknown;
}

const COUNTERS: { key: string; label: string }[] = [
  { key: 'filesSeen', label: 'Files seen' },
  { key: 'fingerprinted', label: 'Fingerprinted' },
  { key: 'alreadyFingerprinted', label: 'Already fingerprinted' },
  { key: 'skippedNoFingerprint', label: 'Skipped (no fingerprint)' },
  { key: 'unreadable', label: 'Unreadable' },
  { key: 'merged', label: 'Merged' },
  { key: 'candidatesAdded', label: 'Candidates added' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
];

function libraryName(ctx: JobTypeContext, options: SimilarImagesJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

function distance(value: unknown): string {
  return typeof value === 'number' ? String(value) : 'default';
}

registerJobType('similar-images', {
  label: 'Similar images',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as SimilarImagesJobOptions;
    const parts = [
      `Library: ${libraryName(ctx, options)}`,
      options.autoMerge === false
        ? 'Merge: off (review only)'
        : `Merge at distance: ${distance(options.autoMergeDistance)}`,
      `Review up to distance: ${distance(options.reviewDistance)}`,
    ];
    const selection = describeSelection(options);
    if (selection) parts.push(selection);
    const ignored = selectionIgnoreCount(options);
    if (ignored > 0) parts.push(`Ignore list: ${ignored} patterns`);
    return parts.join(' / ');
  },
  processedKey: 'filesSeen',
  counters(ctx) {
    return COUNTERS.map(({ key, label }) => ({
      label,
      value: typeof ctx.statusData?.[key] === 'number' ? (ctx.statusData[key] as number) : 0,
    }));
  },
  Options: SimilarImagesOptions,
  Details: SimilarImagesDetails,
});
