import { readFile } from 'node:fs/promises';
import * as fs from 'node:fs';
import * as Path from 'node:path';
import sharp from 'sharp';
import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { getLlmSettings, type LlmSettings } from '../db/settings_operations.ts';
import { ValidationError } from '../db/errors.ts';
import type { LlmClient } from '../services/llmClient.ts';
import { findContent } from '../routes/content.ts';
import { MAX_PREVIEW_SOURCE_BYTES } from '../routes/previews.ts';
import { isPositiveInt } from '../routes/util.ts';
import { parseSelection, SelectionWalker } from './selection.ts';
import type { JobSelection, ScanFs } from './selection.ts';

export type AutoTagValueKind = 'none' | 'text' | 'number';

export type AutoTagTagOptions = {
  tagId: number;
  tagName?: string; //Presentation only: name of tagId, for the jobs UI
  valueKind: AutoTagValueKind;
  hint?: string; //Per-tag instruction for the model
};

export type AutoTagOptions = {
  libraryId: number;
  selection: JobSelection;
  prompt: string;
  tags: AutoTagTagOptions[];
  maxImageSize?: number;
};

export const DEFAULT_MAX_IMAGE_SIZE = 1024;
export const MAX_PROMPT_LENGTH = 20_000;
export const MAX_HINT_LENGTH = 2_000;
export const MAX_TAGS = 50;
export const MAX_EXCHANGES = 50;
export const MAX_TEXT_LENGTH = 16_000;
export const MAX_REQUEST_ERRORS_IN_A_ROW = 3;
export const NO_ENDPOINT_MESSAGE = 'Auto-tag needs an LLM endpoint. An admin sets it in Settings.';

const VALUE_KINDS: AutoTagValueKind[] = ['none', 'text', 'number'];

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function parseAutoTagOptions(
  raw: unknown,
  support: { directories: boolean; files: boolean },
): AutoTagOptions {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Auto-tag options must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { libraryId, prompt, tags, maxImageSize } = record;
  if (!isInteger(libraryId)) throw new Error('libraryId must be an integer');
  const selection = parseSelection(record, support, 'Auto-tag');

  if (typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error('prompt must be a non-empty string');
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`prompt may hold at most ${MAX_PROMPT_LENGTH} characters`);
  }
  if (!Array.isArray(tags) || tags.length === 0 || tags.length > MAX_TAGS) {
    throw new Error(`tags must be an array of 1 to ${MAX_TAGS} entries`);
  }
  const seen = new Set<number>();
  const parsedTags = tags.map((entry): AutoTagTagOptions => {
    if (typeof entry !== 'object' || entry === null) throw new Error('each tag must be an object');
    const { tagId, tagName, valueKind, hint } = entry as Record<string, unknown>;
    if (!isPositiveInt(tagId)) throw new Error('tagId must be a positive integer');
    if (seen.has(tagId)) throw new Error('tags must not repeat a tagId');
    seen.add(tagId);
    if (!VALUE_KINDS.includes(valueKind as AutoTagValueKind)) {
      throw new Error("valueKind must be 'none', 'text', or 'number'");
    }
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
      valueKind: valueKind as AutoTagValueKind,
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
    tags: parsedTags,
    ...(maxImageSize !== undefined ? { maxImageSize } : {}),
  };
}

/** A tag the model may apply. `name` is unique in the job: a duplicate gets ` (#id)`. */
export type TagChoice = {
  tagId: number;
  name: string;
  valueKind: AutoTagValueKind;
  hint?: string;
};

export function buildTagChoices(
  tags: { tagId: number; name: string; valueKind: AutoTagValueKind; hint?: string }[],
): TagChoice[] {
  const counts = new Map<string, number>();
  for (const tag of tags) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
  return tags.map((tag) => ({
    ...tag,
    name: (counts.get(tag.name) ?? 0) > 1 ? `${tag.name} (#${tag.tagId})` : tag.name,
  }));
}

export type ToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export function buildToolDefinition(choices: TagChoice[]): ToolDefinition {
  const textTags = choices.filter((c) => c.valueKind === 'text').map((c) => c.name);
  const numberTags = choices.filter((c) => c.valueKind === 'number').map((c) => c.name);
  const valueNotes = [
    textTags.length > 0 ? `Tags that take a text value: ${textTags.join(', ')}.` : '',
    numberTags.length > 0 ? `Tags that take a number value: ${numberTags.join(', ')}.` : '',
    'Other tags take no value.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    type: 'function',
    function: {
      name: 'apply_tag',
      description:
        'Apply one tag to the image. Call this function one time for each tag that applies.',
      parameters: {
        type: 'object',
        properties: {
          tag: { type: 'string', enum: choices.map((c) => c.name), description: 'The tag name.' },
          value: { type: 'string', description: `An optional value for the tag. ${valueNotes}` },
        },
        required: ['tag'],
      },
    },
  };
}

export type ImageMetadata = {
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
): ImageMetadata['appliedTags'] {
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

export function buildUserText(metadata: ImageMetadata, choices: TagChoice[]): string {
  const lines = choices.map((choice) => {
    const kind =
      choice.valueKind === 'none'
        ? 'no value'
        : choice.valueKind === 'text'
          ? 'text value'
          : 'number value';
    return `- ${choice.name} (${kind})${choice.hint ? `: ${choice.hint}` : ''}`;
  });
  return [
    'Image metadata:',
    JSON.stringify(metadata, null, 2),
    '',
    'Tags you can apply:',
    ...lines,
  ].join('\n');
}

export type ParsedToolCall =
  | { ok: true; choice: TagChoice; value: string | null }
  | { ok: false; tag: string | null; value: string | null; reason: string };

/** Reads the tool calls of one model reply. A call that is not usable gets a reason. */
export function parseToolCalls(toolCalls: unknown, choices: TagChoice[]): ParsedToolCall[] {
  if (!Array.isArray(toolCalls)) return [];
  const byName = new Map(choices.map((c) => [c.name, c]));
  return toolCalls.map((call): ParsedToolCall => {
    const fn = (call as { function?: { name?: unknown; arguments?: unknown } } | null)?.function;
    if (!fn || fn.name !== 'apply_tag') {
      return {
        ok: false,
        tag: null,
        value: null,
        reason: `Unknown tool "${String(fn?.name ?? '')}"`,
      };
    }
    let args: unknown = fn.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        return { ok: false, tag: null, value: null, reason: 'Arguments are not valid JSON' };
      }
    }
    if (typeof args !== 'object' || args === null) {
      return { ok: false, tag: null, value: null, reason: 'Arguments are not an object' };
    }
    const { tag, value } = args as Record<string, unknown>;
    const valueText =
      typeof value === 'string' ? value : typeof value === 'number' ? String(value) : null;
    if (typeof tag !== 'string') {
      return { ok: false, tag: null, value: valueText, reason: 'The tag is missing' };
    }
    const choice = byName.get(tag);
    if (!choice) {
      return { ok: false, tag, value: valueText, reason: 'The tag is not in the list' };
    }
    return {
      ok: true,
      choice,
      value: valueText !== null && valueText.trim() !== '' ? valueText.trim() : null,
    };
  });
}

export type AppliedOutcome = 'applied' | 'duplicate' | 'ignored-value' | 'invalid';

export type AppliedEntry = {
  tag: string | null;
  value: string | null;
  outcome: AppliedOutcome;
  reason?: string;
};

export type ApplyTotals = {
  tagsApplied: number;
  valuesApplied: number;
  duplicateValuesSkipped: number;
  invalidToolCalls: number;
};

/** Writes the calls for one file in one transaction. */
export function applyToolCalls(
  db: Db,
  libraryId: number,
  fileId: number,
  calls: ParsedToolCall[],
): { applied: AppliedEntry[]; totals: ApplyTotals } {
  const totals: ApplyTotals = {
    tagsApplied: 0,
    valuesApplied: 0,
    duplicateValuesSkipped: 0,
    invalidToolCalls: 0,
  };
  const applied: AppliedEntry[] = [];

  const applyOne = (call: Extract<ParsedToolCall, { ok: true }>): AppliedEntry => {
    const { choice, value } = call;
    const entry: AppliedEntry = { tag: choice.name, value, outcome: 'applied' };
    let number: number | null = null;
    if (choice.valueKind === 'number' && value !== null) {
      number = Number(value);
      if (!Number.isFinite(number)) {
        return { ...entry, outcome: 'invalid', reason: 'The value is not a number' };
      }
    }
    const instance = () =>
      taggingOps
        .getFileInstances(db, [fileId], libraryId)
        .get(fileId)
        ?.find((i) => i.tagId === choice.tagId);
    const hadTag = instance() !== undefined;
    taggingOps.tagFile(db, fileId, choice.tagId, libraryId);
    if (!hadTag) totals.tagsApplied++;

    if (choice.valueKind === 'none') {
      if (value !== null)
        return { ...entry, outcome: 'ignored-value', reason: 'The tag takes no value' };
      return hadTag
        ? { ...entry, outcome: 'duplicate', reason: 'The tag is already on the file' }
        : entry;
    }
    if (value === null) {
      return hadTag
        ? { ...entry, outcome: 'duplicate', reason: 'The tag is already on the file' }
        : entry;
    }
    const values = instance()?.values ?? [];
    if (choice.valueKind === 'text') {
      if (values.some((v) => v.kind === 'text' && v.text === value)) {
        totals.duplicateValuesSkipped++;
        return { ...entry, outcome: 'duplicate', reason: 'The value is already on the file' };
      }
      taggingOps.createTextFileValue(db, fileId, choice.tagId, value, libraryId);
    } else {
      if (values.some((v) => v.kind === 'number' && v.number === number)) {
        totals.duplicateValuesSkipped++;
        return { ...entry, outcome: 'duplicate', reason: 'The value is already on the file' };
      }
      taggingOps.createNumberFileValue(db, fileId, choice.tagId, number as number, libraryId);
    }
    totals.valuesApplied++;
    return entry;
  };

  db.transaction(() => {
    for (const call of calls) {
      if (!call.ok) {
        totals.invalidToolCalls++;
        applied.push({ tag: call.tag, value: call.value, outcome: 'invalid', reason: call.reason });
        continue;
      }
      try {
        const entry = db.transaction(() => applyOne(call))();
        if (entry.outcome === 'invalid') totals.invalidToolCalls++;
        applied.push(entry);
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        totals.invalidToolCalls++;
        applied.push({
          tag: call.choice.name,
          value: call.value,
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
  if (!location || location.size > MAX_PREVIEW_SOURCE_BYTES) return null;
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

export default class AutoTagModule implements JobModule<AutoTagOptions> {
  name = 'auto-tag';
  selection = { directories: true, files: true };
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  private fs: ScanFs;

  constructor({
    llmClient,
    loadImage = loadResizedImage,
    fs: scanFs = fs,
  }: {
    llmClient: LlmClient;
    loadImage?: ImageLoader;
    fs?: ScanFs;
  }) {
    this.llmClient = llmClient;
    this.loadImage = loadImage;
    this.fs = scanFs;
  }

  parseOptions(raw: unknown): AutoTagOptions {
    return parseAutoTagOptions(raw, this.selection);
  }

  createJob(options: AutoTagOptions, db: Db, callbacks: JobCallbacks) {
    const settings = getLlmSettings(db);
    if (settings.baseUrl === '' || settings.model === '') {
      throw new ValidationError(NO_ENDPOINT_MESSAGE);
    }
    return new AutoTagJob(options, db, callbacks, {
      settings,
      llmClient: this.llmClient,
      loadImage: this.loadImage,
      fs: this.fs,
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

type Counters = {
  state: string;
  message: string;
  imagesSent: number;
  filesTagged: number;
  tagsApplied: number;
  valuesApplied: number;
  duplicateValuesSkipped: number;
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

class AutoTagJob implements Job {
  private db: Db;
  private options: AutoTagOptions;
  private callbacks: JobCallbacks;
  private settings: LlmSettings;
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  private walker: SelectionWalker;
  private choices: TagChoice[];
  private tool: ToolDefinition;
  private seen = new Set<number>();
  private taggedFiles = new Set<number>();
  private exchanges: Exchange[] = [];
  private controller = new AbortController();
  private finished = false;
  private errorsInARow = 0;

  private counters: Counters = {
    state: 'running',
    message: 'running...',
    imagesSent: 0,
    filesTagged: 0,
    tagsApplied: 0,
    valuesApplied: 0,
    duplicateValuesSkipped: 0,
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
    options: AutoTagOptions,
    db: Db,
    callbacks: JobCallbacks,
    deps: { settings: LlmSettings; llmClient: LlmClient; loadImage: ImageLoader; fs: ScanFs },
  ) {
    this.db = db;
    this.options = options;
    this.callbacks = callbacks;
    this.settings = deps.settings;
    this.llmClient = deps.llmClient;
    this.loadImage = deps.loadImage;

    const record = libOps.getLibraryById(db, options.libraryId);
    if (!record) throw new Error('Library not found');
    //Resolving the tags now fails job creation (400) instead of failing mid-run.
    this.choices = buildTagChoices(
      options.tags.map((tag) => {
        taggingOps.requireTagInLibrary(db, tag.tagId, options.libraryId);
        const alias = taggingOps.getTagPrimaryAlias(db, tag.tagId, options.libraryId);
        return {
          tagId: tag.tagId,
          name: alias?.text ?? tag.tagName ?? `tag ${tag.tagId}`,
          valueKind: tag.valueKind,
          ...(tag.hint !== undefined ? { hint: tag.hint } : {}),
        };
      }),
    );
    this.tool = buildToolDefinition(this.choices);
    this.walker = new SelectionWalker({
      db,
      libraryId: options.libraryId,
      rootPath: record.root_path,
      selection: options.selection,
      fs: deps.fs,
    });
  }

  execute() {
    if (this.finished) return;
    let step: ReturnType<SelectionWalker['step']>;
    try {
      step = this.walker.step();
    } catch (error) {
      this.fail(error);
      return;
    }
    if (step.done) {
      this.finished = true;
      this.counters.state = 'complete';
      this.counters.message = 'complete';
      this.callbacks.jobComplete();
      return;
    }
    if (!step.entry) {
      this.callbacks.stepComplete();
      return;
    }
    const entry = step.entry;
    this.processEntry(entry.path, entry.source === 'file' ? entry.fileId : null)
      .then(() => {
        if (!this.finished) this.callbacks.stepComplete();
      })
      .catch((error) => this.fail(error));
  }

  halt() {
    this.finished = true;
    this.counters.state = 'halted';
    this.controller.abort();
  }

  private fail(error: unknown) {
    if (this.finished) return;
    this.finished = true;
    console.error('Error during auto-tag:', error);
    this.counters.state = 'error';
    this.counters.message = error instanceof Error ? error.message : 'Error during auto-tag';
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
    const metadata: ImageMetadata = {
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
      tools: [this.tool],
      tool_choice: 'auto',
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
      exchange.note = 'no tool calls';
    } else {
      const calls = parseToolCalls(rawCalls, this.choices);
      const { applied, totals } = applyToolCalls(this.db, this.options.libraryId, fileId, calls);
      exchange.applied = applied;
      this.counters.tagsApplied += totals.tagsApplied;
      this.counters.valuesApplied += totals.valuesApplied;
      this.counters.duplicateValuesSkipped += totals.duplicateValuesSkipped;
      this.counters.invalidToolCalls += totals.invalidToolCalls;
      if (applied.some((a) => a.outcome !== 'invalid')) this.taggedFiles.add(fileId);
    }
    this.record(exchange);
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
      tools: this.tool,
      exchanges: this.exchanges,
    } as unknown as JobStatus;
  }
}
