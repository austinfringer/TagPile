/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { Db } from '../db/index.ts';
import type { JobCallbacks } from '../services/jobManager.ts';
import { createTestDb } from '../test/helpers.ts';
import { createLibrary } from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { saveLlmSettings } from '../db/settings_operations.ts';
import { createLlmClient } from '../services/llmClient.ts';
import { fakeFs } from '../test/fakeFs.ts';
import LibraryScanModule from './libraryScan.ts';
import type { ImageLoader } from './llm.ts';
import DecisionModule, {
  DEFAULT_QUESTION_TEXT,
  MAX_IMAGE_SIDE,
  MIN_IMAGE_SIDE,
  jevCanvasSize,
  readVerdicts,
  resolveQuestions,
  verdictFor,
  type DecisionOptions,
} from './decision.ts';

const ROOT = '/library';

const answers = (map: Record<string, unknown>, usage: unknown = { input_tokens: 100, cost: 0.5 }) =>
  new Response(JSON.stringify({ id: 'gen-dec-1', answers: map, usage }));

const noul = (p: number) => ({ type: 'noul', noul: p });

describe('DecisionModule', () => {
  let db: Db;
  let libraryId: number;
  let animals: number;
  let cat: number;
  let tabby: number;
  let dog: number;
  let outdoor: number;
  let requests: { url: string; init: RequestInit; body: any }[];
  let respond: (n: number, body: any) => Response | Promise<Response>;
  const loadImage: ImageLoader = vi.fn(async () => ({
    jpeg: Buffer.alloc(2048),
    width: 640,
    height: 480,
    sourceWidth: 1600,
    sourceHeight: 1200,
    sourceFormat: 'png',
  }));

  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push({ url: String(url), init: init ?? {}, body });
    return respond(requests.length, body);
  }) as typeof fetch;

  const fs = fakeFs({ 'b.png': 'y', 'a.png': 'x', 'notes.txt': 'z' }, ROOT);
  const module = () => new DecisionModule({ llmClient: createLlmClient(fetchFn), loadImage });

  const options = (extra: Partial<DecisionOptions> = {}) => ({
    libraryId,
    selection: { directories: ['.'], fileIds: [], ignorePaths: [] },
    instructions: 'Judge the photo.',
    questions: [{ tagId: outdoor }],
    ...extra,
  });

  function run(raw: unknown = options()) {
    const mod = module();
    const callbacks = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const job = mod.createJob(mod.parseOptions(raw), db, callbacks satisfies JobCallbacks);
    const finished = new Promise<void>((resolve) => {
      const next = () => {
        if (callbacks.jobComplete.mock.calls.length || callbacks.jobFailed.mock.calls.length) {
          return resolve();
        }
        job.execute();
      };
      callbacks.stepComplete.mockImplementation(() => setImmediate(next));
      callbacks.jobComplete.mockImplementation(() => resolve());
      callbacks.jobFailed.mockImplementation(() => resolve());
      next();
    });
    return { job, callbacks, finished };
  }

  const fileId = (path: string) =>
    (db.prepare('SELECT file_id FROM locations WHERE path = ?').get(path) as { file_id: number })
      .file_id;
  const tagIds = (id: number) =>
    (
      db
        .prepare('SELECT tag_id FROM file_tag_relationships WHERE file_id = ? ORDER BY tag_id')
        .all(id) as { tag_id: number }[]
    ).map((r) => r.tag_id);
  const onlyA = () =>
    ({ directories: [], fileIds: [fileId('a.png')], ignorePaths: [], query: null }) as any;

  beforeEach(() => {
    db = createTestDb();
    libraryId = createLibrary(db, 'lib', ROOT);
    //animals (category) > cat > tabby; animals > dog; outdoor stands alone.
    animals = taggingOps.createTag(db, { alias: 'animals', libraryId, isCategory: true });
    cat = taggingOps.createTag(db, {
      alias: 'cat',
      libraryId,
      parentId: animals,
      wikiText: 'A small feline.',
    });
    tabby = taggingOps.createTag(db, { alias: 'tabby', libraryId, parentId: cat });
    dog = taggingOps.createTag(db, { alias: 'dog', libraryId, parentId: animals });
    outdoor = taggingOps.createTag(db, { alias: 'outdoor', libraryId });
    taggingOps.addAlias(db, cat, 'kitty', libraryId);
    saveLlmSettings(db, {
      baseUrl: '',
      model: '',
      apiKey: 'sk-secret',
      timeoutSeconds: 30,
      maxConcurrentRequests: 1,
      decisionBaseUrl: 'http://or.test/api/v1',
      decisionModel: 'typesafe/jev-1.16',
      applyThreshold: 0.8,
      uncertainThreshold: 0.5,
    });
    requests = [];
    respond = (_n, body) =>
      answers(Object.fromEntries(Object.keys(body.questions).map((key) => [key, noul(0.1)])));
    const scan = new LibraryScanModule({ fs });
    const callbacks = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const job = scan.createJob(scan.parseOptions({ libraryId }), db, callbacks);
    while (!callbacks.jobComplete.mock.calls.length) job.execute();
  });

  describe('parseOptions', () => {
    const parse = (extra: Record<string, unknown>) => () =>
      module().parseOptions({ ...options(), ...extra });

    it('accepts valid options and trims the text', () => {
      expect(
        parse({
          instructions: '  Look.  ',
          maxImageSize: 512,
          questions: [{ tagId: 3, tagName: 'cat', recursive: true, text: '  Is it {tag}?  ' }],
        })(),
      ).toMatchObject({
        instructions: 'Look.',
        maxImageSize: 512,
        questions: [{ tagId: 3, tagName: 'cat', recursive: true, text: 'Is it {tag}?' }],
      });
    });
    it('drops an empty text and a false recursive', () => {
      const parsed = parse({ questions: [{ tagId: 3, text: ' ', recursive: false }] })();
      expect(parsed.questions[0]).toEqual({ tagId: 3 });
    });
    it('accepts missing instructions', () => {
      const raw: Record<string, unknown> = options();
      delete raw.instructions;
      expect(module().parseOptions(raw).instructions).toBe('');
    });
    it('rejects bad questions', () => {
      expect(parse({ questions: [] })).toThrow('questions');
      expect(parse({ questions: 'cat' })).toThrow('questions');
      expect(parse({ questions: [{ tagId: 1 }, { tagId: 1 }] })).toThrow('repeat');
      expect(parse({ questions: [{ tagId: 0 }] })).toThrow('tagId');
      expect(parse({ questions: [{ tagId: 1, recursive: 'yes' }] })).toThrow('recursive');
      expect(parse({ questions: [{ tagId: 1, text: 'x'.repeat(2001) }] })).toThrow('at most');
    });
    it('rejects bad instructions and image sizes', () => {
      expect(parse({ instructions: 3 })).toThrow('instructions');
      expect(parse({ instructions: 'x'.repeat(20_001) })).toThrow('instructions');
      expect(parse({ maxImageSize: MIN_IMAGE_SIDE - 1 })).toThrow('maxImageSize');
      expect(parse({ maxImageSize: MAX_IMAGE_SIDE + 1 })).toThrow('maxImageSize');
    });
  });

  describe('resolveQuestions', () => {
    const names = (entries: Parameters<typeof resolveQuestions>[2]) =>
      resolveQuestions(db, libraryId, entries).map((q) => q.name);

    it('expands a recursive entry and strips the categories', () => {
      expect(names([{ tagId: animals, recursive: true }])).toEqual(['cat', 'dog', 'tabby']);
      expect(names([{ tagId: cat, recursive: true }])).toEqual(['cat', 'tabby']);
    });
    it('rejects a category without recursive', () => {
      expect(() => names([{ tagId: animals }])).toThrow('category');
    });
    it('rejects a category with nothing under it', () => {
      const empty = taggingOps.createTag(db, { alias: 'empty', libraryId, isCategory: true });
      expect(() => names([{ tagId: empty, recursive: true }])).toThrow('no tag');
    });
    it('rejects a tag of another library', () => {
      const other = createLibrary(db, 'other', '/other');
      const foreign = taggingOps.createTag(db, { alias: 'foreign', libraryId: other });
      expect(() => names([{ tagId: foreign }])).toThrow();
    });
    it('gives each tag one question, and the entry without recursive wins', () => {
      const questions = resolveQuestions(db, libraryId, [
        { tagId: animals, recursive: true, text: 'Is there a {tag}?' },
        { tagId: tabby, text: 'Striped {tag}?' },
      ]);
      expect(questions.map((q) => [q.name, q.text])).toEqual([
        ['tabby', 'Striped tabby?'],
        ['cat', 'Is there a cat?'],
        ['dog', 'Is there a dog?'],
      ]);
    });
    it('uses the default text and adds the aliases and wiki', () => {
      const [question] = resolveQuestions(db, libraryId, [{ tagId: cat }]);
      expect(question!.key).toBe(`tag_${cat}`);
      expect(question!.text).toBe(DEFAULT_QUESTION_TEXT.replace('{tag}', 'cat'));
      expect(question!.instructions).toContain(question!.text);
      const details = JSON.parse(question!.instructions.slice(question!.instructions.indexOf('{')));
      expect(details).toEqual({ name: 'cat', aliases: ['kitty'], wiki: 'A small feline.' });
    });
  });

  describe('verdicts', () => {
    const thresholds = { applyThreshold: 0.8, uncertainThreshold: 0.5 };
    it('applies the thresholds', () => {
      expect(verdictFor(0.8, thresholds)).toBe('applied');
      expect(verdictFor(0.79, thresholds)).toBe('uncertain');
      expect(verdictFor(0.5, thresholds)).toBe('uncertain');
      expect(verdictFor(0.49, thresholds)).toBe('rejected');
    });
    it('reads refusals and bad answers', () => {
      const questions = resolveQuestions(db, libraryId, [{ tagId: cat }, { tagId: dog }]);
      questions.push({ ...questions[0]!, key: 'tag_x', tagId: 999, name: 'x' });
      const entries = readVerdicts(
        questions,
        { [`tag_${cat}`]: { type: 'refusal' }, [`tag_${dog}`]: { type: 'noul', noul: 2 } },
        thresholds,
      );
      expect(entries.map((e) => e.verdict)).toEqual(['refused', 'invalid', 'invalid']);
    });
  });

  describe('jevCanvasSize', () => {
    it('keeps a mid-size image and shrinks a large one', () => {
      expect(jevCanvasSize(800, 600, 1024)).toEqual({ width: 800, height: 600 });
      expect(jevCanvasSize(4000, 3000, 1024)).toEqual({ width: 1024, height: 768 });
    });
    it('enlarges a small image to the minimum side', () => {
      expect(jevCanvasSize(100, 50, 1024)).toEqual({ width: 560, height: 280 });
    });
    it('pads a long, thin image', () => {
      expect(jevCanvasSize(5000, 100, 1024)).toEqual({ width: 1024, height: 280 });
    });
    it('keeps the size limit in range', () => {
      expect(jevCanvasSize(4000, 4000, 9000)).toEqual({ width: 1568, height: 1568 });
    });
  });

  it('fails when no decision endpoint is set', () => {
    saveLlmSettings(db, {
      baseUrl: '',
      model: '',
      apiKey: '',
      timeoutSeconds: 30,
      maxConcurrentRequests: 1,
      decisionModel: '',
    });
    expect(() => run()).toThrow('decision endpoint');
  });

  it('sends one request for each image with the state and the questions', async () => {
    taggingOps.tagFile(db, fileId('a.png'), dog, libraryId);
    const { finished, callbacks } = run(
      options({ questions: [{ tagId: cat }, { tagId: outdoor }] }),
    );
    await finished;
    expect(callbacks.jobComplete).toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    const first = requests[0]!;
    expect(first.url).toBe('http://or.test/api/v1/decisions');
    expect((first.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret');
    expect(first.body.model).toBe('typesafe/jev-1.16');
    expect(first.body.state[0]).toBe('Judge the photo.');
    expect(first.body.state[1]).toContain('"path": "a.png"');
    expect(first.body.state[1]).toContain('"tag": "dog"');
    expect(first.body.state[2].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(Object.keys(first.body.questions)).toEqual([`tag_${cat}`, `tag_${outdoor}`]);
    expect(first.body.questions[`tag_${cat}`]).toMatchObject({ type: 'noul' });
    expect(first.body.questions[`tag_${cat}`].instructions).toContain('A small feline.');
  });

  it('puts the wiki of each tag on the file in the state', async () => {
    taggingOps.tagFile(db, fileId('a.png'), cat, libraryId);
    const { finished } = run(options({ selection: onlyA() }));
    await finished;
    expect(requests[0]!.body.state[1]).toContain('"wiki": "A small feline."');
  });

  it('leaves out empty instructions', async () => {
    const { finished } = run(options({ instructions: '', selection: onlyA() }));
    await finished;
    expect(requests[0]!.body.state).toHaveLength(2);
  });

  it('applies, holds for review, and rejects by the thresholds', async () => {
    respond = () =>
      answers({
        [`tag_${cat}`]: noul(0.9),
        [`tag_${dog}`]: noul(0.6),
        [`tag_${tabby}`]: noul(0.1),
      });
    const { finished, job } = run(
      options({ selection: onlyA(), questions: [{ tagId: animals, recursive: true }] }),
    );
    await finished;
    expect(tagIds(fileId('a.png'))).toEqual([cat]);
    const status = job.status() as any;
    expect(status).toMatchObject({
      imagesSent: 1,
      requestsSent: 1,
      questionsAsked: 3,
      filesTagged: 1,
      tagsApplied: 1,
      uncertainAnswers: 1,
      rejectedAnswers: 1,
      filesToReview: 1,
      inputTokens: 100,
      costUsd: 0.5,
      endpoint: { baseUrl: 'http://or.test/api/v1', model: 'typesafe/jev-1.16' },
      thresholds: { apply: 0.8, uncertain: 0.5 },
    });
    expect(status.questions.map((q: any) => q.name)).toEqual(['cat', 'dog', 'tabby']);
    expect(status.review).toEqual([
      {
        fileId: fileId('a.png'),
        path: 'a.png',
        entries: [{ tagId: dog, tag: 'dog', probability: 0.6, verdict: 'uncertain' }],
      },
    ]);
    expect(status.files[0].entries.map((e: any) => e.verdict)).toEqual([
      'applied',
      'uncertain',
      'rejected',
    ]);
    expect(status.files[0].state[1]).toMatch(/^\[image: 640x480 JPEG/);
  });

  it('skips the questions about tags that the file has already', async () => {
    taggingOps.tagFile(db, fileId('a.png'), outdoor, libraryId);
    const { finished, job } = run(
      options({ selection: onlyA(), questions: [{ tagId: outdoor }, { tagId: dog }] }),
    );
    await finished;
    expect(Object.keys(requests[0]!.body.questions)).toEqual([`tag_${dog}`]);
    const status = job.status() as any;
    expect(status.questionsSkipped).toBe(1);
    expect(status.files[0].skipped).toEqual(['outdoor']);
  });

  it('sends no request when the file has every tag', async () => {
    taggingOps.tagFile(db, fileId('a.png'), outdoor, libraryId);
    const { finished, job } = run(options({ selection: onlyA() }));
    await finished;
    expect(requests).toHaveLength(0);
    expect((job.status() as any).files[0].note).toContain('no request');
  });

  it('skips files that are not images', async () => {
    const { finished, job } = run();
    await finished;
    expect(requests).toHaveLength(2);
    expect(job.status()).toMatchObject({ skippedNotImage: 1 });
  });

  it('logs a failed request and fails after three in a row', async () => {
    for (const name of ['c.png', 'd.png']) fs.tree[name] = name;
    const scan = new LibraryScanModule({ fs });
    const cb = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const scanJob = scan.createJob(scan.parseOptions({ libraryId }), db, cb);
    while (!cb.jobComplete.mock.calls.length) scanJob.execute();
    respond = () => new Response('{"error":{"code":402,"message":"no credits"}}', { status: 402 });
    const { finished, callbacks, job } = run();
    await finished;
    expect(callbacks.jobFailed).toHaveBeenCalled();
    const status = job.status() as any;
    expect(status.requestErrors).toBe(3);
    expect(status.files[0].error).toContain('HTTP 402');
  });

  it('counts a reply with no answers as an error', async () => {
    respond = () => new Response('{}');
    const { finished, job } = run(options({ selection: onlyA() }));
    await finished;
    expect((job.status() as any).files[0].error).toBe('The reply has no answers');
  });
});

describe('the jevCanvasSize canvas in sharp', () => {
  it('gives a JPEG of the canvas size with fit contain', async () => {
    const png = await sharp({
      create: { width: 50, height: 2000, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const canvas = jevCanvasSize(50, 2000, 1024);
    const { info } = await sharp(png)
      .resize({ ...canvas, fit: 'contain', background: '#ffffff' })
      .jpeg()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([280, 1024]);
  });
});
