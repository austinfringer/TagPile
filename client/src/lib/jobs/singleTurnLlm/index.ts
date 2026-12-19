import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import SingleTurnLlmOptions from './SingleTurnLlmOptions.svelte';
import SingleTurnLlmDetails from './SingleTurnLlmDetails.svelte';

interface SingleTurnJobOptions {
  libraryId?: unknown;
  tools?: unknown;
  tags?: unknown;
  maxImageSize?: unknown;
}

const COUNTERS: { key: string; label: string }[] = [
  { key: 'imagesSent', label: 'Images sent' },
  { key: 'filesTagged', label: 'Files tagged' },
  { key: 'tagsApplied', label: 'Tags applied' },
  { key: 'valuesApplied', label: 'Values applied' },
  { key: 'unsureApplications', label: 'Unsure applications' },
  { key: 'filesToReview', label: 'Files to review' },
  { key: 'invalidToolCalls', label: 'Invalid tool calls' },
  { key: 'requestErrors', label: 'Request errors' },
  { key: 'skippedNotImage', label: 'Not images' },
  { key: 'unreadableImages', label: 'Unreadable images' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
  { key: 'promptTokens', label: 'Prompt tokens' },
  { key: 'completionTokens', label: 'Completion tokens' },
];

function libraryName(ctx: JobTypeContext, options: SingleTurnJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

function toolNames(options: SingleTurnJobOptions): string {
  //A saved auto-tag job has no tool list; the server gives it add_tag.
  if (options.tools === undefined) return 'add_tag';
  if (!Array.isArray(options.tools)) return 'Unknown tools';
  return options.tools.length > 0 ? options.tools.map(String).join(', ') : 'None';
}

function tagNames(options: SingleTurnJobOptions): string {
  if (!Array.isArray(options.tags)) return 'Unknown tags';
  if (options.tags.length === 0) return 'None';
  return options.tags
    .map((tag: { tagName?: unknown; tagId?: unknown }) =>
      typeof tag?.tagName === 'string' ? tag.tagName : `#${String(tag?.tagId)}`,
    )
    .join(', ');
}

registerJobType('single-turn-llm', {
  label: 'Single turn LLM',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as SingleTurnJobOptions;
    const parts = [
      `Library: ${libraryName(ctx, options)}`,
      `Tools: ${toolNames(options)}`,
      `Tags: ${tagNames(options)}`,
    ];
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
  Options: SingleTurnLlmOptions,
  Details: SingleTurnLlmDetails,
});
