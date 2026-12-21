import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import DecisionDetails from './DecisionDetails.svelte';
import DecisionOptions from './DecisionOptions.svelte';

interface DecisionJobOptions {
  libraryId?: unknown;
  questions?: unknown;
}

const COUNTERS: { key: string; label: string }[] = [
  { key: 'imagesSent', label: 'Images sent' },
  { key: 'questionsAsked', label: 'Questions asked' },
  { key: 'filesTagged', label: 'Files tagged' },
  { key: 'tagsApplied', label: 'Tags applied' },
  { key: 'uncertainAnswers', label: 'Uncertain answers' },
  { key: 'filesToReview', label: 'Files to review' },
  { key: 'rejectedAnswers', label: 'Rejected answers' },
  { key: 'refusals', label: 'Refusals' },
  { key: 'invalidAnswers', label: 'Invalid answers' },
  { key: 'questionsSkipped', label: 'Questions skipped (tag on file)' },
  { key: 'requestErrors', label: 'Request errors' },
  { key: 'skippedNotImage', label: 'Not images' },
  { key: 'unreadableImages', label: 'Unreadable images' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
  { key: 'inputTokens', label: 'Input tokens' },
];

function libraryName(ctx: JobTypeContext, options: DecisionJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

/** The question tags, e.g. `cat, animals (recursive)`. */
export function questionNames(options: DecisionJobOptions): string {
  if (!Array.isArray(options.questions)) return 'Unknown';
  if (options.questions.length === 0) return 'None';
  return options.questions
    .map((question: { tagName?: unknown; tagId?: unknown; recursive?: unknown }) => {
      const name =
        typeof question?.tagName === 'string' ? question.tagName : `#${String(question?.tagId)}`;
      return question?.recursive === true ? `${name} (recursive)` : name;
    })
    .join(', ');
}

registerJobType('decision', {
  label: 'Decision model',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as DecisionJobOptions;
    const parts = [`Library: ${libraryName(ctx, options)}`, `Questions: ${questionNames(options)}`];
    const selection = describeSelection(options);
    if (selection) parts.push(selection);
    const ignored = selectionIgnoreCount(options);
    if (ignored > 0) parts.push(`Ignore list: ${ignored} patterns`);
    return parts.join(' / ');
  },
  processedKey: 'filesProcessed',
  counters(ctx) {
    const value = (key: string) =>
      typeof ctx.statusData?.[key] === 'number' ? (ctx.statusData[key] as number) : 0;
    return [
      ...COUNTERS.map(({ key, label }) => ({ label, value: value(key) })),
      { label: 'Cost (USD)', value: `$${value('costUsd').toFixed(4)}` },
    ];
  },
  Options: DecisionOptions,
  Details: DecisionDetails,
});
