import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import LlmOptions from './LlmOptions.svelte';
import LlmDetails from './LlmDetails.svelte';

interface LlmJobOptions {
  libraryId?: unknown;
  tools?: unknown;
  tags?: unknown;
  maxImageSize?: unknown;
  maxTurns?: unknown;
}

const COUNTERS: { key: string; label: string }[] = [
  { key: 'imagesSent', label: 'Images sent' },
  { key: 'requestsSent', label: 'Requests sent' },
  { key: 'filesTagged', label: 'Files tagged' },
  { key: 'tagsApplied', label: 'Tags applied' },
  { key: 'valuesApplied', label: 'Values applied' },
  { key: 'unsureApplications', label: 'Unsure applications' },
  { key: 'filesToReview', label: 'Files to review' },
  { key: 'tagsRecommended', label: 'Tags recommended' },
  { key: 'tagLookups', label: 'Tag lookups' },
  { key: 'invalidToolCalls', label: 'Invalid tool calls' },
  { key: 'turnLimitReached', label: 'Turn limit reached' },
  { key: 'requestErrors', label: 'Request errors' },
  { key: 'skippedNotImage', label: 'Not images' },
  { key: 'unreadableImages', label: 'Unreadable images' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
  { key: 'promptTokens', label: 'Prompt tokens' },
  { key: 'completionTokens', label: 'Completion tokens' },
];

function libraryName(ctx: JobTypeContext, options: LlmJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

function toolNames(options: LlmJobOptions): string {
  //A saved auto-tag job has no tool list; the server gives it add_tag.
  if (options.tools === undefined) return 'add_tag';
  if (!Array.isArray(options.tools)) return 'Unknown tools';
  return options.tools.length > 0 ? options.tools.map(String).join(', ') : 'None';
}

function tagNames(options: LlmJobOptions): string {
  if (!Array.isArray(options.tags)) return 'Unknown tags';
  if (options.tags.length === 0) return 'None';
  return options.tags
    .map((tag: { tagName?: unknown; tagId?: unknown; recursive?: unknown }) => {
      const name = typeof tag?.tagName === 'string' ? tag.tagName : `#${String(tag?.tagId)}`;
      return tag?.recursive === true ? `${name} (recursive)` : name;
    })
    .join(', ');
}

registerJobType('llm', {
  label: 'LLM',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as LlmJobOptions;
    const parts = [
      `Library: ${libraryName(ctx, options)}`,
      `Tools: ${toolNames(options)}`,
      `Tags: ${tagNames(options)}`,
      `Max turns: ${typeof options.maxTurns === 'number' ? options.maxTurns : 1}`,
    ];
    const selection = describeSelection(options);
    if (selection) parts.push(selection);
    const ignored = selectionIgnoreCount(options);
    if (ignored > 0) parts.push(`Ignore list: ${ignored} patterns`);
    return parts.join(' / ');
  },
  processedKey: 'filesProcessed',
  counters(ctx) {
    return COUNTERS.map(({ key, label }) => ({
      label,
      value: typeof ctx.statusData?.[key] === 'number' ? (ctx.statusData[key] as number) : 0,
    }));
  },
  Options: LlmOptions,
  Details: LlmDetails,
});
