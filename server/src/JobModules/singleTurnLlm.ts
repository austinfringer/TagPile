import { readFile } from 'node:fs/promises';
import * as Path from 'node:path';
import sharp from 'sharp';
import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { getLlmSettings, type LlmSettings } from '../db/settings_operations.ts';
import { ConflictError, NotFoundError, ValidationError } from '../db/errors.ts';
import type { LlmClient } from '../services/llmClient.ts';
import { findContent } from '../routes/content.ts';
import { MAX_IMAGE_SOURCE_BYTES } from '../services/previews/image.ts';
import { isPositiveInt } from '../routes/util.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import { parseSelection, type JobSelection, type SelectionSupport } from './selection.ts';

/** The tools that a run can give to the model. */
export const TOOL_NAMES = ['add_tag'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type SingleTurnTagOptions = {
  tagId: number;
  tagName?: string; //Presentation only: name of tagId, for the jobs UI
  hint?: string; //Per-tag instruction for the model
};

export type SingleTurnLlmOptions = {
  libraryId: number;
  selection: JobSelection;
  prompt: string;
  tools: ToolName[];
  tags: SingleTurnTagOptions[];
  maxImageSize?: number;
};

export type ValueType = 'text' | 'number' | 'tag';
const VALUE_TYPES: ValueType[] = ['text', 'number', 'tag'];

export const DEFAULT_MAX_IMAGE_SIZE = 1024;
export const MAX_PROMPT_LENGTH = 20_000;
export const MAX_HINT_LENGTH = 2_000;
export const MAX_TAGS = 50;
export const MAX_EXCHANGES = 50;
export const MAX_REVIEW_FILES = 500;
export const MAX_TEXT_LENGTH = 16_000;
export const MAX_REQUEST_ERRORS_IN_A_ROW = 3;
export const NO_ENDPOINT_MESSAGE =
  'The single turn LLM job needs an LLM endpoint. An admin sets it in Settings.';

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function parseSingleTurnLlmOptions(
  raw: unknown,
  support: SelectionSupport,
): SingleTurnLlmOptions {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Single turn LLM options must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { libraryId, prompt, tools, tags, maxImageSize } = record;
  if (!isInteger(libraryId)) throw new Error('libraryId must be an integer');
  const selection = parseSelection(record, support, 'Single turn LLM');

  if (typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error('prompt must be a non-empty string');
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`prompt may hold at most ${MAX_PROMPT_LENGTH} characters`);
  }

  //A saved auto-tag job has no tool list: it used apply_tag, which is add_tag now.
  const toolList = tools === undefined ? ['add_tag'] : tools;
  if (!Array.isArray(toolList)) throw new Error('tools must be an array');
  const parsedTools: ToolName[] = [];
  for (const tool of toolList) {
    if (!TOOL_NAMES.includes(tool as ToolName)) {
      throw new Error(`tools may hold only ${TOOL_NAMES.join(', ')}`);
    }
    if (parsedTools.includes(tool as ToolName)) throw new Error('tools must not repeat a tool');
    parsedTools.push(tool as ToolName);
  }

  if (!Array.isArray(tags) || tags.length > MAX_TAGS) {
    throw new Error(`tags must be an array of at most ${MAX_TAGS} entries`);
  }
  if (parsedTools.includes('add_tag') && tags.length === 0) {
    throw new Error('add_tag needs at least one tag in tags');
  }
  const seen = new Set<number>();
  const parsedTags = tags.map((entry): SingleTurnTagOptions => {
    if (typeof entry !== 'object' || entry === null) throw new Error('each tag must be an object');
    //A saved auto-tag job also has valueKind. The model now gives the value type, so it is ignored.
    const { tagId, tagName, hint } = entry as Record<string, unknown>;
    if (!isPositiveInt(tagId)) throw new Error('tagId must be a positive integer');
    if (seen.has(tagId)) throw new Error('tags must not repeat a tagId');
    seen.add(tagId);
    if (tagName !== undefined && typeof tagName !== 'string') {
      throw new Error('tagName must be a string');
    }
    if (hint !== undefined && typeof hint !== 'string') throw new Error('hint must be a string');
    if (typeof hint === 'string' && hint.length > MAX_HINT_LENGTH) {
      throw new Error(`hint may hold at most ${MAX_HINT_LENGTH} characters`);
    }
    const cleanHint = typeof hint === 'string' ? hint.trim() : '';
    return {
      tagId,
      ...(tagName !== undefined ? { tagName } : {}),
      ...(cleanHint !== '' ? { hint: cleanHint } : {}),
    };
  });
  if (
    maxImageSize !== undefined &&
    (!isInteger(maxImageSize) || maxImageSize < 256 || maxImageSize > 4096)
  ) {
    throw new Error('maxImageSize must be an integer from 256 to 4096');
  }
  return {
    libraryId,
    selection,
    prompt,
    tools: parsedTools,
    tags: parsedTags,
    ...(maxImageSize !== undefined ? { maxImageSize } : {}),
  };
}

/** A tag the model may name. `name` is unique in the job: a duplicate gets ` (#id)`.
 *  `aliases` are the other aliases of the tag; the model may use them too. */
export type TagChoice = {
  tagId: number;
  name: string;
  aliases: string[];
  hint?: string;
};

export function buildTagChoices(
  tags: { tagId: number; name: string; aliases?: string[]; hint?: string }[],
): TagChoice[] {
  const counts = new Map<string, number>();
  for (const tag of tags) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
  return tags.map((tag) => ({
    ...tag,
    aliases: (tag.aliases ?? []).filter((alias) => alias !== tag.name),
    name: (counts.get(tag.name) ?? 0) > 1 ? `${tag.name} (#${tag.tagId})` : tag.name,
  }));
}

export type TagResolver = (text: string) => { choice: TagChoice } | { error: string };

/** Finds the tag that a name or an alias names. An exact match comes first, then a match
 *  that ignores case. A text that names two tags of the list is ambiguous. */
export function buildTagResolver(choices: TagChoice[]): TagResolver {
  const exact = new Map<string, Set<TagChoice>>();
  const folded = new Map<string, Set<TagChoice>>();
  const add = (map: Map<string, Set<TagChoice>>, key: string, choice: TagChoice) => {
    const set = map.get(key) ?? new Set<TagChoice>();
    set.add(choice);
    map.set(key, set);
  };
  for (const choice of choices) {
    for (const text of [choice.name, ...choice.aliases]) {
      add(exact, text, choice);
      add(folded, text.toLowerCase(), choice);
    }
  }
  return (text) => {
    const trimmed = text.trim();
    const matches = exact.get(trimmed) ?? folded.get(trimmed.toLowerCase());
    if (!matches || matches.size === 0) return { error: 'The tag is not in the list' };
    if (matches.size > 1) return { error: `"${trimmed}" names more than one tag` };
    return { choice: [...matches][0]! };
  };
}

/** Every text that names a tag of the list, for the enum of the tool. */
export function tagNameEnum(choices: TagChoice[]): string[] {
  return [...new Set(choices.flatMap((choice) => [choice.name, ...choice.aliases]))];
}

export type ToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export function buildAddTagTool(choices: TagChoice[]): ToolDefinition {
  return {
    type: 'function',
    function: {
      name: 'add_tag',
      description:
        'Add one tag to the file, with an optional value. Call this function one time for each ' +
        'tag that applies, and one time for each value. Adding a tag that is already on the ' +
        'file changes nothing. Each call with a value adds that value again.',
      parameters: {
        type: 'object',
        properties: {
          tag: {
            type: 'string',
            enum: tagNameEnum(choices),
            description: 'The tag name, or one of its aliases.',
          },
          value: {
            type: 'string',
            description: 'An optional value for the tag. Give it only when the tag needs a value.',
          },
          value_type: {
            type: 'string',
            enum: VALUE_TYPES,
            description:
              'The type of the value: text, number, or tag (the value is the name of another ' +
              'tag in the list). The default is text.',
          },
          unsure: {
            type: 'boolean',
            description:
              'Set to true when you are not sure that the tag or the value is correct. ' +
              'A person then checks it.',
          },
        },
        required: ['tag'],
      },
    },
  };
}

export function buildToolDefinitions(tools: ToolName[], choices: TagChoice[]): ToolDefinition[] {
  return tools.map((tool) => {
    switch (tool) {
      case 'add_tag':
        return buildAddTagTool(choices);
    }
  });
}

export type FileMetadata = {
  path: string;
  name: string;
  extension: string | null;
  sizeBytes: number | null;
  created: string | null;
  modified: string | null;
  width: number | null;
  height: number | null;
  format: string | null;
  appliedTags: { tag: string; values?: (string | number)[] }[];
};

export function describeAppliedTags(
  instances: taggingOps.FileInstance[],
): FileMetadata['appliedTags'] {
  const names = new Map(instances.map((i) => [i.tagId, i.name ?? `tag ${i.tagId}`]));
  return instances.map((instance) => {
    const values: (string | number)[] = [];
    for (const value of instance.values) {
      if (value.kind === 'text') values.push(value.text);
      else if (value.kind === 'number') values.push(value.number);
      else if (value.kind === 'tag')
        values.push(names.get(value.refTagId) ?? `tag ${value.refTagId}`);
    }
    return {
      tag: instance.name ?? `tag ${instance.tagId}`,
      ...(values.length > 0 ? { values } : {}),
    };
  });
}

export function buildUserText(metadata: FileMetadata, choices: TagChoice[]): string {
  const text = ['File metadata:', JSON.stringify(metadata, null, 2)];
  if (choices.length > 0) {
    text.push('', 'Tags you can use:');
    for (const choice of choices) {
      const aliases = choice.aliases.length > 0 ? ` (aliases: ${choice.aliases.join(', ')})` : '';
      text.push(`- ${choice.name}${aliases}${choice.hint ? `: ${choice.hint}` : ''}`);
    }
  }
  return text.join('\n');
}

export type ParsedValue =
  | { type: 'text'; text: string }
  | { type: 'number'; number: number }
  | { type: 'tag'; ref: TagChoice };

export type ParsedToolCall =
  | {
      ok: true;
      tool: 'add_tag';
      choice: TagChoice;
      value: ParsedValue | null;
      valueText: string | null;
      unsure: boolean;
    }
  | {
      ok: false;
      tool: string | null;
      tag: string | null;
      value: string | null;
      valueType: ValueType | null;
      unsure: boolean;
      reason: string;
    };

type Failed = Extract<ParsedToolCall, { ok: false }>;

const failed = (reason: string, extra: Partial<Failed> = {}): Failed => ({
  ok: false,
  tool: null,
  tag: null,
  value: null,
  valueType: null,
  unsure: false,
  reason,
  ...extra,
});

function parseAddTag(args: Record<string, unknown>, resolve: TagResolver): ParsedToolCall {
  const { tag, value, value_type, unsure } = args;
  const valueText =
    typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : null;
  const hasValue = valueText !== null && valueText !== '';
  const isUnsure = unsure === true || unsure === 'true';
  const base: Partial<Failed> = {
    tool: 'add_tag',
    tag: typeof tag === 'string' ? tag : null,
    value: hasValue ? valueText : null,
    unsure: isUnsure,
  };
  if (typeof tag !== 'string') return failed('The tag is missing', base);
  if (value_type !== undefined && value_type !== null && value_type !== '') {
    if (!VALUE_TYPES.includes(value_type as ValueType)) {
      return failed("value_type must be 'text', 'number', or 'tag'", base);
    }
  }
  const resolved = resolve(tag);
  if ('error' in resolved) return failed(resolved.error, base);
  const ok = { ok: true as const, tool: 'add_tag' as const, choice: resolved.choice };
  if (!hasValue) return { ...ok, value: null, valueText: null, unsure: isUnsure };

  const type: ValueType = VALUE_TYPES.includes(value_type as ValueType)
    ? (value_type as ValueType)
    : typeof value === 'number'
      ? 'number'
      : 'text';
  const withType = { ...base, valueType: type };
  let parsed: ParsedValue;
  if (type === 'number') {
    const number = Number(valueText);
    if (!Number.isFinite(number)) return failed('The value is not a number', withType);
    parsed = { type, number };
  } else if (type === 'tag') {
    const ref = resolve(valueText);
    if ('error' in ref) return failed(`The value tag: ${ref.error.toLowerCase()}`, withType);
    parsed = { type, ref: ref.choice };
  } else {
    parsed = { type, text: valueText };
  }
  return { ...ok, value: parsed, valueText, unsure: isUnsure };
}

/** Reads the tool calls of one model reply. A call that is not usable gets a reason. Only the
 *  tools of the run are accepted. */
export function parseToolCalls(
  toolCalls: unknown,
  tools: ToolName[],
  choices: TagChoice[],
): ParsedToolCall[] {
  if (!Array.isArray(toolCalls)) return [];
  const resolve = buildTagResolver(choices);
  return toolCalls.map((call): ParsedToolCall => {
    const fn = (call as { function?: { name?: unknown; arguments?: unknown } } | null)?.function;
    const name = typeof fn?.name === 'string' ? fn.name : '';
    if (!fn || !tools.includes(name as ToolName)) {
      return failed(`Unknown tool "${name}"`, { tool: name || null });
    }
    let args: unknown = fn.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        return failed('Arguments are not valid JSON', { tool: name });
      }
    }
    if (typeof args !== 'object' || args === null) {
      return failed('Arguments are not an object', { tool: name });
    }
    return parseAddTag(args as Record<string, unknown>, resolve);
  });
}

export type AppliedOutcome = 'applied' | 'duplicate' | 'invalid';

export type AppliedEntry = {
  tool: string | null;
  tag: string | null;
  value: string | null;
  valueType: ValueType | null;
  unsure: boolean;
  outcome: AppliedOutcome;
  reason?: string;
};

export type ApplyTotals = {
  tagsApplied: number;
  valuesApplied: number;
  invalidToolCalls: number;
  unsureApplications: number;
};

/** Writes the calls for one file in one transaction. Adding a tag is idempotent; each value
 *  is added again, so two calls with the same value give two values. */
export function applyToolCalls(
  db: Db,
  libraryId: number,
  fileId: number,
  calls: ParsedToolCall[],
): { applied: AppliedEntry[]; totals: ApplyTotals } {
  const totals: ApplyTotals = {
    tagsApplied: 0,
    valuesApplied: 0,
    invalidToolCalls: 0,
    unsureApplications: 0,
  };
  const applied: AppliedEntry[] = [];

  const applyOne = (call: Extract<ParsedToolCall, { ok: true }>): AppliedEntry => {
    const { choice, value } = call;
    const entry: AppliedEntry = {
      tool: call.tool,
      tag: choice.name,
      value: value?.type === 'tag' ? value.ref.name : call.valueText,
      valueType: value?.type ?? null,
      unsure: call.unsure,
      outcome: 'applied',
    };
    const hadTag =
      taggingOps
        .getFileInstances(db, [fileId], libraryId)
        .get(fileId)
        ?.some((i) => i.tagId === choice.tagId) ?? false;
    taggingOps.tagFile(db, fileId, choice.tagId, libraryId);
    if (!hadTag) totals.tagsApplied++;

    if (value === null) {
      return hadTag
        ? { ...entry, outcome: 'duplicate', reason: 'The tag is already on the file' }
        : entry;
    }
    if (value.type === 'text') {
      taggingOps.createTextFileValue(db, fileId, choice.tagId, value.text, libraryId);
    } else if (value.type === 'number') {
      taggingOps.createNumberFileValue(db, fileId, choice.tagId, value.number, libraryId);
    } else {
      taggingOps.createRefFileValue(db, fileId, choice.tagId, value.ref.tagId, libraryId);
    }
    totals.valuesApplied++;
    return entry;
  };

  db.transaction(() => {
    for (const call of calls) {
      if (!call.ok) {
        totals.invalidToolCalls++;
        applied.push({
          tool: call.tool,
          tag: call.tag,
          value: call.value,
          valueType: call.valueType,
          unsure: call.unsure,
          outcome: 'invalid',
          reason: call.reason,
        });
        continue;
      }
      try {
        const entry = db.transaction(() => applyOne(call))();
        if (entry.unsure) totals.unsureApplications++;
        applied.push(entry);
      } catch (error) {
        if (
          !(error instanceof ValidationError) &&
          !(error instanceof ConflictError) &&
          !(error instanceof NotFoundError)
        ) {
          throw error;
        }
        totals.invalidToolCalls++;
        applied.push({
          tool: call.tool,
          tag: call.choice.name,
          value: call.valueText,
          valueType: call.value?.type ?? null,
          unsure: call.unsure,
          outcome: 'invalid',
          reason: error.message,
        });
      }
    }
  })();
  return { applied, totals };
}

export type LoadedImage = {
  jpeg: Buffer;
  width: number; //Size of the resized image that the model gets
  height: number;
  sourceWidth: number | null;
  sourceHeight: number | null;
  sourceFormat: string | null;
};

/** Reads and resizes one file. Returns null when the file has no readable copy in the library
 *  or is too large. Throws when sharp cannot decode the bytes. */
export type ImageLoader = (
  db: Db,
  fileId: number,
  libraryId: number,
  maxImageSize: number,
) => Promise<LoadedImage | null>;

export const loadResizedImage: ImageLoader = async (db, fileId, libraryId, maxImageSize) => {
  const location = await findContent(db, { fileId }, [libraryId]);
  if (!location || location.size > MAX_IMAGE_SOURCE_BYTES) return null;
  const buffer = await readFile(location.fullPath);
  const source = await sharp(buffer).metadata();
  const { data, info } = await sharp(buffer)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: maxImageSize, height: maxImageSize, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return {
    jpeg: data,
    width: info.width,
    height: info.height,
    sourceWidth: source.width ?? null,
    sourceHeight: source.height ?? null,
    sourceFormat: source.format ?? null,
  };
};

export default class SingleTurnLlmModule implements JobModule<SingleTurnLlmOptions> {
  name = 'single-turn-llm';
  selection: SelectionSupport = { directories: true, files: true, source: 'database' };
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  constructor({
    llmClient,
    loadImage = loadResizedImage,
  }: {
    llmClient: LlmClient;
    loadImage?: ImageLoader;
  }) {
    this.llmClient = llmClient;
    this.loadImage = loadImage;
  }

  parseOptions(raw: unknown): SingleTurnLlmOptions {
    return parseSingleTurnLlmOptions(raw, this.selection);
  }

  createJob(options: SingleTurnLlmOptions, db: Db, callbacks: JobCallbacks) {
    const settings = getLlmSettings(db);
    if (settings.baseUrl === '' || settings.model === '') {
      throw new ValidationError(NO_ENDPOINT_MESSAGE);
    }
    return new SingleTurnLlmJob(options, db, callbacks, {
      settings,
      llmClient: this.llmClient,
      loadImage: this.loadImage,
    }) as Job;
  }
}

type Exchange = {
  fileId: number;
  path: string;
  durationMs: number;
  request: { messages: unknown[] };
  response?: {
    status: number;
    content: string | null;
    reasoning_content?: string;
    tool_calls: unknown[];
    finish_reason: string | null;
    usage: unknown;
  };
  error?: string;
  applied: AppliedEntry[];
  note?: string;
};

/** A file with at least one tag or value that the model marked as unsure. */
type ReviewFile = {
  fileId: number;
  path: string;
  entries: AppliedEntry[];
};

type Counters = {
  state: string;
  message: string;
  imagesSent: number;
  filesTagged: number;
  tagsApplied: number;
  valuesApplied: number;
  unsureApplications: number;
  filesToReview: number;
  invalidToolCalls: number;
  requestErrors: number;
  skippedNotImage: number;
  unreadableImages: number;
  filesNotInLibrary: number;
  entriesIgnored: number;
  promptTokens: number;
  completionTokens: number;
};

const cap = (text: string): string =>
  text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}... [cut]` : text;

const isoDate = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

class SingleTurnLlmJob implements Job {
  private db: Db;
  private options: SingleTurnLlmOptions;
  private callbacks: JobCallbacks;
  private settings: LlmSettings;
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  private walker: DbSelectionWalker;
  private choices: TagChoice[];
  private tools: ToolDefinition[];
  private seen = new Set<number>();
  private taggedFiles = new Set<number>();
  private exchanges: Exchange[] = [];
  private review: ReviewFile[] = [];
  private controller = new AbortController();
  private finished = false;
  private errorsInARow = 0;
  private walkerDone = false;
  private inFlight = 0;
  private parked = false;
  private concurrency: number;

  private counters: Counters = {
    state: 'running',
    message: 'running...',
    imagesSent: 0,
    filesTagged: 0,
    tagsApplied: 0,
    valuesApplied: 0,
    unsureApplications: 0,
    filesToReview: 0,
    invalidToolCalls: 0,
    requestErrors: 0,
    skippedNotImage: 0,
    unreadableImages: 0,
    filesNotInLibrary: 0,
    entriesIgnored: 0,
    promptTokens: 0,
    completionTokens: 0,
  };

  constructor(
    options: SingleTurnLlmOptions,
    db: Db,
    callbacks: JobCallbacks,
    deps: { settings: LlmSettings; llmClient: LlmClient; loadImage: ImageLoader },
  ) {
    this.db = db;
    this.options = options;
    this.callbacks = callbacks;
    this.settings = deps.settings;
    this.llmClient = deps.llmClient;
    this.loadImage = deps.loadImage;
    this.concurrency = Math.max(1, deps.settings.maxConcurrentRequests);

    const record = libOps.getLibraryById(db, options.libraryId);
    if (!record) throw new Error('Library not found');
    //Resolving the tags now fails job creation (400) instead of failing mid-run.
    this.choices = buildTagChoices(
      options.tags.map((tag) => {
        taggingOps.requireTagInLibrary(db, tag.tagId, options.libraryId);
        const aliases = taggingOps.getTagAliases(db, tag.tagId, options.libraryId);
        const primary = aliases.find((alias) => alias.is_primary) ?? aliases[0];
        return {
          tagId: tag.tagId,
          name: primary?.text ?? tag.tagName ?? `tag ${tag.tagId}`,
          aliases: aliases.map((alias) => alias.text),
          ...(tag.hint !== undefined ? { hint: tag.hint } : {}),
        };
      }),
    );
    this.tools = buildToolDefinitions(options.tools, this.choices);
    this.walker = new DbSelectionWalker({
      db,
      libraryId: options.libraryId,
      selection: options.selection,
    });
  }

  /**
   * Takes at most one walker step, then starts its request without waiting for the reply.
   * Up to `settings.maxConcurrentRequests` requests run at the same time. When that many run,
   * the next step waits until one of them ends.
   */
  execute() {
    if (this.finished) return;
    if (!this.walkerDone) {
      let step: ReturnType<DbSelectionWalker['step']>;
      try {
        step = this.walker.step();
      } catch (error) {
        this.fail(error);
        return;
      }
      if (step.done) this.walkerDone = true;
      else if (step.entry) this.start(step.entry.path, step.entry.fileId);
    }
    this.advance();
  }

  halt() {
    this.finished = true;
    this.counters.state = 'halted';
    this.controller.abort();
  }

  private start(path: string, fileId: number | null) {
    this.inFlight++;
    this.processEntry(path, fileId)
      .catch((error) => this.fail(error))
      .finally(() => {
        this.inFlight--;
        if (this.parked) {
          this.parked = false;
          this.advance();
        }
      });
  }

  /** Asks for the next step, completes the job, or parks until a request ends. */
  private advance() {
    if (this.finished) return;
    if (this.walkerDone) {
      if (this.inFlight > 0) {
        this.parked = true;
        return;
      }
      this.finished = true;
      this.counters.state = 'complete';
      this.counters.message = 'complete';
      this.callbacks.jobComplete();
      return;
    }
    if (this.inFlight >= this.concurrency) {
      this.parked = true;
      return;
    }
    this.callbacks.stepComplete();
  }

  private fail(error: unknown) {
    if (this.finished) return;
    this.finished = true;
    this.controller.abort();
    console.error('Error during single turn LLM job:', error);
    this.counters.state = 'error';
    this.counters.message =
      error instanceof Error ? error.message : 'Error during single turn LLM job';
    this.callbacks.jobFailed(error);
  }

  private async processEntry(path: string, knownFileId: number | null) {
    const location = fileOps.checkPathExists(this.db, path, this.options.libraryId);
    const fileId = knownFileId ?? location?.file_id ?? null;
    if (!location || fileId === null || location.missing !== 0) {
      this.counters.filesNotInLibrary++;
      return;
    }
    if (this.seen.has(fileId)) return;
    this.seen.add(fileId);

    const extension = location.extension ?? fileOps.extensionFromPath(path);
    if (fileOps.fileTypeForExtension(extension) !== 'image') {
      this.counters.skippedNotImage++;
      return;
    }

    let image: LoadedImage | null;
    try {
      image = await this.loadImage(this.db, fileId, this.options.libraryId, this.maxImageSize());
    } catch {
      image = null;
    }
    if (this.finished) return;
    if (!image) {
      this.counters.unreadableImages++;
      return;
    }

    const instances = taggingOps.getFileInstances(this.db, [fileId], this.options.libraryId);
    const metadata: FileMetadata = {
      path,
      name: Path.basename(path),
      extension,
      sizeBytes: fileOps.getFileById(this.db, fileId)?.size ?? null,
      created: isoDate(location.created_at),
      modified: isoDate(location.modified_at),
      width: image.sourceWidth,
      height: image.sourceHeight,
      format: image.sourceFormat,
      appliedTags: describeAppliedTags(instances.get(fileId) ?? []),
    };
    const text = buildUserText(metadata, this.choices);
    const url = `data:image/jpeg;base64,${image.jpeg.toString('base64')}`;
    const body = {
      model: this.settings.model,
      messages: [
        { role: 'system', content: this.options.prompt },
        {
          role: 'user',
          content: [
            { type: 'text', text },
            { type: 'image_url', image_url: { url } },
          ],
        },
      ],
      ...(this.tools.length > 0 ? { tools: this.tools, tool_choice: 'auto' } : {}),
    };
    const marker = `[image: ${image.width}x${image.height} JPEG, ${Math.max(1, Math.round(image.jpeg.length / 1024))} KB]`;
    const exchange: Exchange = {
      fileId,
      path,
      durationMs: 0,
      request: {
        messages: [
          { role: 'system', content: cap(this.options.prompt) },
          {
            role: 'user',
            content: [
              { type: 'text', text: cap(text) },
              { type: 'image_url', image_url: { url: marker } },
            ],
          },
        ],
      },
      applied: [],
    };

    this.counters.imagesSent++;
    const started = Date.now();
    let result: Awaited<ReturnType<LlmClient['chat']>>;
    try {
      result = await this.llmClient.chat(this.settings, body, this.controller.signal);
    } catch (error) {
      if (this.finished) return;
      exchange.durationMs = Date.now() - started;
      exchange.error = (error as Error).message;
      this.record(exchange);
      this.counters.requestErrors++;
      this.errorsInARow++;
      if (this.errorsInARow >= MAX_REQUEST_ERRORS_IN_A_ROW) this.fail(error);
      return;
    }
    exchange.durationMs = Date.now() - started;
    if (this.finished) return;

    const choice = (result.body as { choices?: unknown[] } | null)?.choices?.[0] as
      | {
          message?: {
            content?: unknown;
            reasoning_content?: unknown;
            tool_calls?: unknown;
          };
          finish_reason?: unknown;
        }
      | undefined;
    if (!choice || typeof choice.message !== 'object' || choice.message === null) {
      const error = new Error('The reply has no choices');
      exchange.error = error.message;
      this.record(exchange);
      this.counters.requestErrors++;
      this.errorsInARow++;
      if (this.errorsInARow >= MAX_REQUEST_ERRORS_IN_A_ROW) this.fail(error);
      return;
    }
    this.errorsInARow = 0;

    const message = choice.message;
    const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const usage = (result.body as { usage?: unknown }).usage;
    const { prompt_tokens, completion_tokens } = (usage ?? {}) as Record<string, unknown>;
    if (typeof prompt_tokens === 'number') this.counters.promptTokens += prompt_tokens;
    if (typeof completion_tokens === 'number') this.counters.completionTokens += completion_tokens;
    exchange.response = {
      status: result.status,
      content: typeof message.content === 'string' ? cap(message.content) : null,
      ...(typeof message.reasoning_content === 'string'
        ? { reasoning_content: cap(message.reasoning_content) }
        : {}),
      tool_calls: rawCalls.map((call) => {
        const c = call as { id?: unknown; type?: unknown; function?: Record<string, unknown> };
        const args = c.function?.arguments;
        return {
          ...c,
          function: {
            ...c.function,
            ...(typeof args === 'string' ? { arguments: cap(args) } : {}),
          },
        };
      }),
      finish_reason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
      usage: usage ?? null,
    };

    if (rawCalls.length === 0) {
      exchange.note = this.tools.length === 0 ? 'no tools in this run' : 'no tool calls';
    } else {
      const calls = parseToolCalls(rawCalls, this.options.tools, this.choices);
      const { applied, totals } = applyToolCalls(this.db, this.options.libraryId, fileId, calls);
      exchange.applied = applied;
      this.counters.tagsApplied += totals.tagsApplied;
      this.counters.valuesApplied += totals.valuesApplied;
      this.counters.invalidToolCalls += totals.invalidToolCalls;
      this.counters.unsureApplications += totals.unsureApplications;
      if (applied.some((a) => a.outcome !== 'invalid')) this.taggedFiles.add(fileId);
      const unsure = applied.filter((a) => a.unsure && a.outcome !== 'invalid');
      if (unsure.length > 0) this.addReview({ fileId, path, entries: unsure });
    }
    this.record(exchange);
  }

  /** Keeps the first MAX_REVIEW_FILES files; `filesToReview` counts all of them. */
  private addReview(file: ReviewFile) {
    this.counters.filesToReview++;
    if (this.review.length < MAX_REVIEW_FILES) this.review.push(file);
  }

  private maxImageSize(): number {
    return this.options.maxImageSize ?? DEFAULT_MAX_IMAGE_SIZE;
  }

  private record(exchange: Exchange) {
    this.exchanges.push(exchange);
    if (this.exchanges.length > MAX_EXCHANGES) this.exchanges.shift();
  }

  status() {
    this.counters.entriesIgnored = this.walker.counters.ignored;
    return {
      ...this.counters,
      filesTagged: this.taggedFiles.size,
      filesNotInLibrary:
        this.counters.filesNotInLibrary +
        this.walker.counters.notInLibrary +
        this.walker.counters.missing,
      endpoint: { baseUrl: this.settings.baseUrl, model: this.settings.model },
      tools: this.tools,
      review: this.review,
      exchanges: this.exchanges,
    } as unknown as JobStatus;
  }
}
