import { readFile } from 'node:fs/promises';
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
import { MAX_IMAGE_SOURCE_BYTES } from '../services/previews/image.ts';
import { isPositiveInt } from '../routes/util.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import { parseSelection, type JobSelection, type SelectionSupport } from './selection.ts';
import {
  describeAppliedTags,
  MAX_LOOKUP_WIKI_LENGTH,
  MAX_REQUEST_ERRORS_IN_A_ROW,
  MAX_REVIEW_FILES,
  MAX_TEXT_LENGTH,
  type FileMetadata,
  type ImageLoader,
  type LoadedImage,
} from './llm.ts';

/** One question entry of the job form: a tag, and with `recursive`, every tag under it. */
export type DecisionQuestionOptions = {
  tagId: number;
  tagName?: string; //Presentation only: name of tagId, for the jobs UI
  /** Also asks about each descendant of the tag. A category tag gives no question itself. */
  recursive?: boolean;
  /** The question text in place of DEFAULT_QUESTION_TEXT. `{tag}` becomes the tag name. */
  text?: string;
};

export type DecisionOptions = {
  libraryId: number;
  selection: JobSelection;
  /** The text at the start of the state, before the file metadata and the image. */
  instructions: string;
  questions: DecisionQuestionOptions[];
  maxImageSize?: number;
};

export const DEFAULT_QUESTION_TEXT = 'Should the tag "{tag}" be applied to this image?';
export const MAX_INSTRUCTIONS_LENGTH = 20_000;
export const MAX_QUESTION_TEXT_LENGTH = 2_000;
/** The most entries in `options.questions`. */
export const MAX_QUESTION_ENTRIES = 50;
/** The most questions in one request, after the recursive entries expand. */
export const MAX_QUESTIONS = 200;
export const MAX_FILE_LOGS = 100;
/** Jev accepts an image side from 256 to 1568 pixels and 78,400 pixels or more in total. A
 *  side of 280 or more meets both lower limits. */
export const MIN_IMAGE_SIDE = 280;
export const MAX_IMAGE_SIDE = 1568;
export const DEFAULT_DECISION_IMAGE_SIZE = 1024;

export const NO_DECISION_ENDPOINT_MESSAGE =
  'The Decision model job needs a decision endpoint and model. An admin sets them in Settings.';

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function parseDecisionOptions(raw: unknown, support: SelectionSupport): DecisionOptions {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Decision model options must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { libraryId, instructions, questions, maxImageSize } = record;
  if (!isInteger(libraryId)) throw new Error('libraryId must be an integer');
  const selection = parseSelection(record, support, 'Decision model');

  const text = instructions ?? '';
  if (typeof text !== 'string') throw new Error('instructions must be a string');
  if (text.length > MAX_INSTRUCTIONS_LENGTH) {
    throw new Error(`instructions may hold at most ${MAX_INSTRUCTIONS_LENGTH} characters`);
  }

  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('questions must be a non-empty array');
  }
  if (questions.length > MAX_QUESTION_ENTRIES) {
    throw new Error(`questions may hold at most ${MAX_QUESTION_ENTRIES} entries`);
  }
  const seen = new Set<number>();
  const parsedQuestions = questions.map((entry): DecisionQuestionOptions => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('each question must be an object');
    }
    const { tagId, tagName, recursive, text: questionText } = entry as Record<string, unknown>;
    if (!isPositiveInt(tagId)) throw new Error('tagId must be a positive integer');
    if (seen.has(tagId)) throw new Error('questions must not repeat a tagId');
    seen.add(tagId);
    if (tagName !== undefined && typeof tagName !== 'string') {
      throw new Error('tagName must be a string');
    }
    if (recursive !== undefined && typeof recursive !== 'boolean') {
      throw new Error('recursive must be a boolean');
    }
    if (questionText !== undefined && typeof questionText !== 'string') {
      throw new Error('text must be a string');
    }
    if (typeof questionText === 'string' && questionText.length > MAX_QUESTION_TEXT_LENGTH) {
      throw new Error(`a question text may hold at most ${MAX_QUESTION_TEXT_LENGTH} characters`);
    }
    const cleanText = typeof questionText === 'string' ? questionText.trim() : '';
    return {
      tagId,
      ...(tagName !== undefined ? { tagName } : {}),
      ...(recursive === true ? { recursive: true } : {}),
      ...(cleanText !== '' ? { text: cleanText } : {}),
    };
  });

  if (
    maxImageSize !== undefined &&
    (!isInteger(maxImageSize) || maxImageSize < MIN_IMAGE_SIDE || maxImageSize > MAX_IMAGE_SIDE)
  ) {
    throw new Error(`maxImageSize must be an integer from ${MIN_IMAGE_SIDE} to ${MAX_IMAGE_SIDE}`);
  }
  return {
    libraryId,
    selection,
    instructions: text.trim(),
    questions: parsedQuestions,
    ...(maxImageSize !== undefined ? { maxImageSize } : {}),
  };
}

/** One question that the job sends for each file. */
export type ResolvedQuestion = {
  /** The key of the question in the request and in the answers. */
  key: string;
  tagId: number;
  name: string;
  /** The question text, with `{tag}` replaced. */
  text: string;
  /** The `instructions` of the request: the text, then the tag name, aliases, and wiki. */
  instructions: string;
};

/** The question text of one tag, with the tag details after it. */
export function buildQuestionInstructions(
  text: string,
  tag: { name: string; aliases: string[]; wiki: string },
): string {
  const wiki =
    tag.wiki.length > MAX_LOOKUP_WIKI_LENGTH
      ? `${tag.wiki.slice(0, MAX_LOOKUP_WIKI_LENGTH)}...`
      : tag.wiki;
  const details = {
    name: tag.name,
    ...(tag.aliases.length > 0 ? { aliases: tag.aliases } : {}),
    ...(wiki !== '' ? { wiki } : {}),
  };
  return [text, '', 'Tag details:', JSON.stringify(details, null, 2)].join('\n');
}

type TagRow = { tagId: number; name: string | null; isCategory: number; wiki: string };

/**
 * Turns the question entries into the questions of one request. A recursive entry adds the tag
 * and each of its descendants. A category tag gives no question, but its descendants do. An
 * entry without `recursive` comes first, so its text wins when a recursive entry also has the
 * tag. Throws a ValidationError for a category entry without `recursive`, for no questions, and
 * for more than MAX_QUESTIONS.
 */
export function resolveQuestions(
  db: Db,
  libraryId: number,
  entries: DecisionQuestionOptions[],
): ResolvedQuestion[] {
  const tagRow = db.prepare(
    `SELECT t.tag_id AS tagId, a.text AS name, t.is_category AS isCategory, t.wiki_text AS wiki
     FROM tags t
     LEFT JOIN aliases a ON a.tag_id = t.tag_id AND a.is_primary = 1
     WHERE t.tag_id = ?`,
  );
  const descendants = db.prepare(
    `SELECT t.tag_id AS tagId, a.text AS name, t.is_category AS isCategory, t.wiki_text AS wiki
     FROM tag_ancestors ta
     JOIN tags t ON t.tag_id = ta.descendant_id
     LEFT JOIN aliases a ON a.tag_id = t.tag_id AND a.is_primary = 1
     WHERE ta.ancestor_id = ? AND t.library_id = ?
     ORDER BY ta.descendant_id != ta.ancestor_id, a.text COLLATE NOCASE, t.tag_id`,
  );
  const otherAliases = db.prepare(
    `SELECT text FROM aliases WHERE tag_id = ? AND is_primary = 0 ORDER BY alias_id`,
  );

  const ordered = [
    ...entries.filter((entry) => !entry.recursive),
    ...entries.filter((entry) => entry.recursive),
  ];
  const questions: ResolvedQuestion[] = [];
  const added = new Set<number>();
  for (const entry of ordered) {
    taggingOps.requireTagInLibrary(db, entry.tagId, libraryId);
    const own = tagRow.get(entry.tagId) as TagRow;
    const label = own.name ?? entry.tagName ?? `tag ${entry.tagId}`;
    if (!entry.recursive && own.isCategory === 1) {
      throw new ValidationError(
        `"${label}" is a category. Turn on recursive to ask about the tags under it.`,
      );
    }
    const rows = entry.recursive ? (descendants.all(entry.tagId, libraryId) as TagRow[]) : [own];
    for (const row of rows) {
      if (row.isCategory === 1 || added.has(row.tagId)) continue;
      added.add(row.tagId);
      const name = row.name ?? `tag ${row.tagId}`;
      const text = (entry.text ?? DEFAULT_QUESTION_TEXT).replaceAll('{tag}', name);
      const aliases = (otherAliases.all(row.tagId) as { text: string }[]).map((a) => a.text);
      questions.push({
        key: `tag_${row.tagId}`,
        tagId: row.tagId,
        name,
        text,
        instructions: buildQuestionInstructions(text, { name, aliases, wiki: row.wiki }),
      });
    }
  }
  if (questions.length === 0) {
    throw new ValidationError(
      'The questions have no tag to ask about: each category has no other tags under it.',
    );
  }
  if (questions.length > MAX_QUESTIONS) {
    throw new ValidationError(
      `The questions expand to ${questions.length} tags. One request may ask about at most ${MAX_QUESTIONS}.`,
    );
  }
  return questions;
}

export type Verdict = 'applied' | 'uncertain' | 'rejected' | 'refused' | 'invalid';

/** The answer to one question for one file. */
export type DecisionEntry = {
  tagId: number;
  tag: string;
  /** The probability that the tag applies; null for a refusal or an answer that is not valid. */
  probability: number | null;
  verdict: Verdict;
  reason?: string;
};

export type Thresholds = { applyThreshold: number; uncertainThreshold: number };

export function verdictFor(probability: number, thresholds: Thresholds): Verdict {
  if (probability >= thresholds.applyThreshold) return 'applied';
  if (probability >= thresholds.uncertainThreshold) return 'uncertain';
  return 'rejected';
}

/** Reads the `answers` of a reply: one entry for each question, in question order. */
export function readVerdicts(
  questions: ResolvedQuestion[],
  answers: unknown,
  thresholds: Thresholds,
): DecisionEntry[] {
  const record =
    typeof answers === 'object' && answers !== null ? (answers as Record<string, unknown>) : {};
  return questions.map((question) => {
    const base = { tagId: question.tagId, tag: question.name };
    const answer = record[question.key] as { type?: unknown; noul?: unknown } | undefined;
    if (answer === undefined || answer === null) {
      return { ...base, probability: null, verdict: 'invalid', reason: 'No answer' };
    }
    if (answer.type === 'refusal') {
      return { ...base, probability: null, verdict: 'refused', reason: 'The model refused' };
    }
    const p = answer.noul;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
      return {
        ...base,
        probability: null,
        verdict: 'invalid',
        reason: 'The answer has no probability from 0 to 1',
      };
    }
    return { ...base, probability: p, verdict: verdictFor(p, thresholds) };
  });
}

/** The canvas size of an image for Jev. The image fits inside `maxSide` and keeps its aspect
 *  ratio. A small image gets larger, so that each side is MIN_IMAGE_SIDE or more. When a long,
 *  thin image cannot get there inside `maxSide`, the canvas adds white space to the short side. */
export function jevCanvasSize(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const limit = Math.min(Math.max(maxSide, MIN_IMAGE_SIDE), MAX_IMAGE_SIDE);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  let scale = Math.min(1, limit / long);
  if (short * scale < MIN_IMAGE_SIDE) scale = Math.min(MIN_IMAGE_SIDE / short, limit / long);
  return {
    width: Math.min(limit, Math.max(MIN_IMAGE_SIDE, Math.round(width * scale))),
    height: Math.min(limit, Math.max(MIN_IMAGE_SIDE, Math.round(height * scale))),
  };
}

/** Reads one file and makes a JPEG in the size limits of Jev (see jevCanvasSize). */
export const loadDecisionImage: ImageLoader = async (db, fileId, libraryId, maxImageSize) => {
  const location = await findContent(db, { fileId }, [libraryId]);
  if (!location || location.size > MAX_IMAGE_SOURCE_BYTES) return null;
  const buffer = await readFile(location.fullPath);
  const source = await sharp(buffer).metadata();
  const oriented = source.autoOrient ?? { width: source.width, height: source.height };
  const canvas = jevCanvasSize(oriented.width, oriented.height, maxImageSize);
  const { data, info } = await sharp(buffer)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ ...canvas, fit: 'contain', background: '#ffffff' })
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

/** The file part of the state: the metadata with the wiki of each tag on the file. */
export type DecisionFileMetadata = Omit<FileMetadata, 'appliedTags'> & {
  appliedTags: { tag: string; values?: (string | number)[]; wiki?: string }[];
};

export function buildMetadataText(metadata: DecisionFileMetadata): string {
  return ['File metadata:', JSON.stringify(metadata, null, 2)].join('\n');
}

export default class DecisionModule implements JobModule<DecisionOptions> {
  name = 'decision';
  selection: SelectionSupport = { directories: true, files: true, source: 'database' };
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  constructor({
    llmClient,
    loadImage = loadDecisionImage,
  }: {
    llmClient: LlmClient;
    loadImage?: ImageLoader;
  }) {
    this.llmClient = llmClient;
    this.loadImage = loadImage;
  }

  parseOptions(raw: unknown): DecisionOptions {
    return parseDecisionOptions(raw, this.selection);
  }

  createJob(options: DecisionOptions, db: Db, callbacks: JobCallbacks) {
    const settings = getLlmSettings(db);
    if (settings.decisionBaseUrl === '' || settings.decisionModel === '') {
      throw new ValidationError(NO_DECISION_ENDPOINT_MESSAGE);
    }
    return new DecisionJob(options, db, callbacks, {
      settings,
      llmClient: this.llmClient,
      loadImage: this.loadImage,
    }) as Job;
  }
}

/** The log of one file. The job keeps the last MAX_FILE_LOGS. */
type FileLog = {
  fileId: number;
  path: string;
  durationMs: number;
  /** The text parts of the state after the instructions, and a marker in place of the image. */
  state: string[];
  /** The tags that the file has already: the job did not ask about them. */
  skipped: string[];
  entries: DecisionEntry[];
  usage?: unknown;
  error?: string;
  note?: string;
};

/** A file with at least one uncertain answer. */
type ReviewFile = {
  fileId: number;
  path: string;
  entries: DecisionEntry[];
};

type Counters = {
  state: string;
  message: string;
  imagesSent: number;
  requestsSent: number;
  questionsAsked: number;
  filesTagged: number;
  tagsApplied: number;
  uncertainAnswers: number;
  filesToReview: number;
  rejectedAnswers: number;
  refusals: number;
  invalidAnswers: number;
  questionsSkipped: number;
  requestErrors: number;
  filesProcessed: number; //Files whose processing ended, for any reason
  skippedNotImage: number;
  unreadableImages: number;
  filesNotInLibrary: number;
  entriesIgnored: number;
  inputTokens: number;
  costUsd: number;
};

const cap = (text: string): string =>
  text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}... [cut]` : text;

const isoDate = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

class DecisionJob implements Job {
  private db: Db;
  private options: DecisionOptions;
  private callbacks: JobCallbacks;
  private settings: LlmSettings;
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  private walker: DbSelectionWalker;
  /** Read one time, when the job is created. */
  private questions: ResolvedQuestion[];
  private wikiOf: (tagId: number) => string;
  private seen = new Set<number>();
  private taggedFiles = new Set<number>();
  private files: FileLog[] = [];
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
    requestsSent: 0,
    questionsAsked: 0,
    filesTagged: 0,
    tagsApplied: 0,
    uncertainAnswers: 0,
    filesToReview: 0,
    rejectedAnswers: 0,
    refusals: 0,
    invalidAnswers: 0,
    questionsSkipped: 0,
    requestErrors: 0,
    filesProcessed: 0,
    skippedNotImage: 0,
    unreadableImages: 0,
    filesNotInLibrary: 0,
    entriesIgnored: 0,
    inputTokens: 0,
    costUsd: 0,
  };

  constructor(
    options: DecisionOptions,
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
    //Resolving the questions now fails job creation (400) instead of failing mid-run.
    this.questions = resolveQuestions(db, options.libraryId, options.questions);

    const wikiCache = new Map<number, string>();
    const wikiRow = db.prepare('SELECT wiki_text FROM tags WHERE tag_id = ?');
    this.wikiOf = (tagId) => {
      let wiki = wikiCache.get(tagId);
      if (wiki === undefined) {
        const text = (wikiRow.get(tagId) as { wiki_text: string } | undefined)?.wiki_text ?? '';
        wiki =
          text.length > MAX_LOOKUP_WIKI_LENGTH
            ? `${text.slice(0, MAX_LOOKUP_WIKI_LENGTH)}...`
            : text;
        wikiCache.set(tagId, wiki);
      }
      return wiki;
    };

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
      //The image comes from the file's shown location (`findContent` by file id).
      //The tags go to entry.fileId.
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
        this.counters.filesProcessed++;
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
    console.error('Error during Decision model job:', error);
    this.counters.state = 'error';
    this.counters.message =
      error instanceof Error ? error.message : 'Error during Decision model job';
    this.callbacks.jobFailed(error);
  }

  private async processEntry(path: string, knownFileId: number | null) {
    const { libraryId } = this.options;
    const location = fileOps.checkPathExists(this.db, path, libraryId);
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

    const instances = taggingOps.getFileInstances(this.db, [fileId], libraryId).get(fileId) ?? [];
    const onFile = new Set(instances.map((instance) => instance.tagId));
    const questions = this.questions.filter((question) => !onFile.has(question.tagId));
    const skipped = this.questions.filter((question) => onFile.has(question.tagId));
    this.counters.questionsSkipped += skipped.length;
    const log: FileLog = {
      fileId,
      path,
      durationMs: 0,
      state: [],
      skipped: skipped.map((question) => question.name),
      entries: [],
    };
    if (questions.length === 0) {
      log.note = 'The file has all the tags of the questions. The job sent no request.';
      this.record(log);
      return;
    }

    let image: LoadedImage | null;
    try {
      image = await this.loadImage(this.db, fileId, libraryId, this.maxImageSize());
    } catch {
      image = null;
    }
    if (this.finished) return;
    if (!image) {
      this.counters.unreadableImages++;
      return;
    }

    const applied = describeAppliedTags(instances);
    const metadata: DecisionFileMetadata = {
      path,
      name: Path.basename(path),
      extension,
      sizeBytes: location.size,
      created: isoDate(location.created_at),
      modified: isoDate(location.modified_at),
      width: image.sourceWidth,
      height: image.sourceHeight,
      format: image.sourceFormat,
      appliedTags: applied.map((tag, i) => {
        const wiki = this.wikiOf(instances[i]!.tagId);
        return { ...tag, ...(wiki !== '' ? { wiki } : {}) };
      }),
    };
    const metadataText = buildMetadataText(metadata);
    const url = `data:image/jpeg;base64,${image.jpeg.toString('base64')}`;
    const marker = `[image: ${image.width}x${image.height} JPEG, ${Math.max(1, Math.round(image.jpeg.length / 1024))} KB]`;
    log.state = [cap(metadataText), marker];

    const body = {
      model: this.settings.decisionModel,
      state: [
        ...(this.options.instructions !== '' ? [this.options.instructions] : []),
        metadataText,
        { type: 'image_url', image_url: { url } },
      ],
      questions: Object.fromEntries(
        questions.map((question) => [
          question.key,
          { type: 'noul', instructions: question.instructions },
        ]),
      ),
    };

    this.counters.imagesSent++;
    this.counters.requestsSent++;
    this.counters.questionsAsked += questions.length;
    const started = Date.now();
    let result: Awaited<ReturnType<LlmClient['decide']>>;
    try {
      result = await this.llmClient.decide(this.settings, body, this.controller.signal);
    } catch (error) {
      if (this.finished) return;
      log.durationMs = Date.now() - started;
      this.requestFailed(log, error as Error);
      return;
    }
    log.durationMs = Date.now() - started;
    if (this.finished) return;

    const reply = result.body as { answers?: unknown; usage?: unknown } | null;
    if (typeof reply?.answers !== 'object' || reply.answers === null) {
      this.requestFailed(log, new Error('The reply has no answers'));
      return;
    }
    this.errorsInARow = 0;
    const usage = reply.usage as { input_tokens?: unknown; cost?: unknown } | undefined;
    if (typeof usage?.input_tokens === 'number') this.counters.inputTokens += usage.input_tokens;
    if (typeof usage?.cost === 'number') this.counters.costUsd += usage.cost;
    log.usage = usage ?? null;

    log.entries = readVerdicts(questions, reply.answers, this.settings);
    for (const entry of log.entries) {
      if (entry.verdict === 'applied') {
        taggingOps.tagFile(this.db, fileId, entry.tagId, libraryId);
        this.counters.tagsApplied++;
        this.taggedFiles.add(fileId);
      } else if (entry.verdict === 'uncertain') this.counters.uncertainAnswers++;
      else if (entry.verdict === 'rejected') this.counters.rejectedAnswers++;
      else if (entry.verdict === 'refused') this.counters.refusals++;
      else this.counters.invalidAnswers++;
    }
    this.record(log);
    const uncertain = log.entries.filter((entry) => entry.verdict === 'uncertain');
    if (uncertain.length > 0) this.addReview({ fileId, path, entries: uncertain });
  }

  private requestFailed(log: FileLog, error: Error) {
    log.error = error.message;
    this.record(log);
    this.counters.requestErrors++;
    this.errorsInARow++;
    if (this.errorsInARow >= MAX_REQUEST_ERRORS_IN_A_ROW) this.fail(error);
  }

  /** Keeps the first MAX_REVIEW_FILES files; `filesToReview` counts all of them. */
  private addReview(file: ReviewFile) {
    this.counters.filesToReview++;
    if (this.review.length < MAX_REVIEW_FILES) this.review.push(file);
  }

  private maxImageSize(): number {
    return this.options.maxImageSize ?? DEFAULT_DECISION_IMAGE_SIZE;
  }

  private record(log: FileLog) {
    this.files.push(log);
    if (this.files.length > MAX_FILE_LOGS) this.files.shift();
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
      endpoint: { baseUrl: this.settings.decisionBaseUrl, model: this.settings.decisionModel },
      thresholds: {
        apply: this.settings.applyThreshold,
        uncertain: this.settings.uncertainThreshold,
      },
      instructions: cap(this.options.instructions),
      questions: this.questions.map(({ tagId, name, text }) => ({ tagId, name, text })),
      review: this.review,
      files: this.files,
    } as unknown as JobStatus;
  }
}
