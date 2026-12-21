import { describeSelection, selectionIgnoreCount } from '../present';
import { registerJobType, type JobTypeContext } from '../registry';
import JsonImportOptions from './JsonImportOptions.svelte';
import JsonImportDetails from './JsonImportDetails.svelte';

interface JsonImportPathOptions {
  path?: unknown;
  tagName?: unknown;
  direct?: unknown;
  createIfMissing?: unknown;
  parentName?: unknown;
}

interface JsonImportJobOptions extends JsonImportPathOptions {
  libraryId?: unknown;
  subpath?: unknown;
  ignorePaths?: unknown;
  paths?: unknown;
}

const IMPORT_COUNTERS: { key: string; label: string }[] = [
  { key: 'jsonFilesFound', label: 'JSON files' },
  { key: 'filesTagged', label: 'Files tagged' },
  { key: 'valuesApplied', label: 'Values applied' },
  { key: 'duplicateValues', label: 'Values already present' },
  { key: 'tagsCreated', label: 'Tags created' },
  { key: 'invalidJson', label: 'Invalid JSON' },
  { key: 'skippedUnknownTargets', label: 'Skipped targets' },
  { key: 'skippedValues', label: 'Skipped values' },
  { key: 'missingTagNames', label: 'Missing tag names' },
  { key: 'createFailures', label: 'Create failures' },
  { key: 'entriesIgnored', label: 'Entries ignored' },
  { key: 'filesWithoutSidecar', label: 'Files without sidecar' },
  { key: 'filesNotInLibrary', label: 'Files not found' },
];

function libraryName(ctx: JobTypeContext, options: JsonImportJobOptions): string {
  const libraryId = typeof options.libraryId === 'number' ? options.libraryId : null;
  return ctx.libraries.find((lib) => lib.library_id === libraryId)?.name ?? 'Unknown library';
}

function createDescription(options: JsonImportPathOptions): string {
  const parent = typeof options.parentName === 'string' ? ` under ${options.parentName}` : '';
  return `creates new tags${parent}`;
}

function pathDescription(options: JsonImportPathOptions): string {
  const path = typeof options.path === 'string' ? options.path : 'Unknown path';
  let mode: string;
  if (options.direct === true) {
    mode = options.createIfMissing === true ? `Direct (${createDescription(options)})` : 'Direct';
  } else {
    mode = typeof options.tagName === 'string' ? options.tagName : 'Unknown tag';
  }
  return `${path} → ${mode}`;
}

registerJobType('json-import', {
  label: 'JSON import',
  selection: { directories: true, files: true },
  minimumVisibility: () => 'editors',
  describe(ctx) {
    const options = (ctx.options ?? {}) as JsonImportJobOptions;
    const parts = [`Library: ${libraryName(ctx, options)}`];
    if (Array.isArray(options.paths)) {
      const paths = options.paths as JsonImportPathOptions[];
      parts.push(`Paths: ${paths.map(pathDescription).join('; ')}`);
      //Legacy: one set of create options for the whole job.
      if (options.createIfMissing === true) {
        const text = createDescription(options);
        parts.push(text.charAt(0).toUpperCase() + text.slice(1));
      }
    } else {
      if (typeof options.path === 'string') parts.push(`Path: ${options.path}`);
      if (options.direct === true) {
        parts.push(
          options.createIfMissing === true ? `Direct (${createDescription(options)})` : 'Direct',
        );
      } else {
        parts.push(`Tag: ${typeof options.tagName === 'string' ? options.tagName : 'Unknown tag'}`);
      }
    }
    const selection = describeSelection(options);
    if (selection) parts.push(selection);
    const ignored = selectionIgnoreCount(options);
    if (ignored > 0) parts.push(`Ignore list: ${ignored} patterns`);
    return parts.join(' / ');
  },
  processedKey: 'jsonFilesFound',
  counters(ctx) {
    return IMPORT_COUNTERS.map(({ key, label }) => ({
      label,
      value: typeof ctx.statusData?.[key] === 'number' ? (ctx.statusData[key] as number) : 0,
    }));
  },
  Options: JsonImportOptions,
  Details: JsonImportDetails,
});
