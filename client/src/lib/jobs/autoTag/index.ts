import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import AutoTagOptions from './AutoTagOptions.svelte';
import AutoTagDetails from './AutoTagDetails.svelte';

interface AutoTagJobOptions {
  libraryId?: unknown;
  tags?: unknown;
  maxImageSize?: unknown;
}

const COUNTERS: { key: string; label: string }[] = [
  { key: 'imagesSent', label: 'Images sent' },
  { key: 'filesTagged', label: 'Files tagged' },
  { key: 'tagsApplied', label: 'Tags applied' },
  { key: 'valuesApplied', label: 'Values applied' },
  { key: 'duplicateValuesSkipped', label: 'Duplicate values skipped' },
  { key: 'invalidToolCalls', label: 'Invalid tool calls' },
  { key: 'requestErrors', label: 'Request errors' },
  { key: 'skippedNotImage', label: 'Not images' },
  { key: 'unreadableImages', label: 'Unreadable images' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
  { key: 'promptTokens', label: 'Prompt tokens' },
  { key: 'completionTokens', label: 'Completion tokens' },
];

function libraryName(ctx: JobTypeContext, options: AutoTagJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

function tagNames(options: AutoTagJobOptions): string {
  if (!Array.isArray(options.tags)) return 'Unknown tags';
  return options.tags
    .map((tag: { tagName?: unknown; tagId?: unknown }) =>
      typeof tag?.tagName === 'string' ? tag.tagName : `#${String(tag?.tagId)}`,
    )
    .join(', ');
}

registerJobType('auto-tag', {
  label: 'Auto-tag',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as AutoTagJobOptions;
    const parts = [`Library: ${libraryName(ctx, options)}`, `Tags: ${tagNames(options)}`];
    const selection = describeSelection(options);
    if (selection) parts.push(selection);
    const ignored = selectionIgnoreCount(options);
    if (ignored > 0) parts.push(`Ignore list: ${ignored} patterns`);
    return parts.join(' / ');
  },
  counters(ctx) {
    return COUNTERS.map(({ key, label }) => ({
      label,
      value: typeof ctx.statusData?.[key] === 'number' ? (ctx.statusData[key] as number) : 0,
    }));
  },
  Options: AutoTagOptions,
  Details: AutoTagDetails,
});
