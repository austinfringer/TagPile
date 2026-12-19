/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/index.ts';
import type { Job, JobCallbacks, JobStatus } from '../services/jobManager.ts';
import { createTestDb } from '../test/helpers.ts';
import { createLibrary } from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { saveLlmSettings } from '../db/settings_operations.ts';
import { createLlmClient } from '../services/llmClient.ts';
import { fakeFs } from '../test/fakeFs.ts';
import LibraryScanModule from './libraryScan.ts';
import SingleTurnLlmModule, {
  buildAddTagTool,
  buildTagChoices,
  buildTagResolver,
  type SingleTurnLlmOptions,
  type ImageLoader,
} from './singleTurnLlm.ts';

const ROOT = '/library';

const toolCall = (args: unknown, name = 'add_tag') => ({
  id: 'call_1',
  type: 'function',
  function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
});

const reply = (toolCalls: unknown[] | undefined, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      choices: [
        {
          message: { content: 'ok', ...(toolCalls ? { tool_calls: toolCalls } : {}), ...extra },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
  );

describe('SingleTurnLlmModule', () => {
  let db: Db;
  let libraryId: number;
  let cat: number;
  let ocr: number;
  let year: number;
  let requests: { url: string; init: RequestInit; body: any }[];
  let respond: (n: number) => Response | Promise<Response>;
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
    return respond(requests.length);
  }) as typeof fetch;

  const fs = fakeFs({ 'b.png': 'y', 'a.png': 'x', 'notes.txt': 'z' }, ROOT);
  const module = () => new SingleTurnLlmModule({ llmClient: createLlmClient(fetchFn), loadImage });

  const options = (extra: Partial<SingleTurnLlmOptions> = {}) => ({
    libraryId,
    selection: { directories: ['.'], fileIds: [], ignorePaths: [] },
    prompt: 'You tag images.',
    tools: ['add_tag'],
    tags: [{ tagId: cat, hint: 'A cat is visible' }, { tagId: ocr }, { tagId: year }],
    ...extra,
  });

  function run(raw: unknown = options()) {
    const mod = module();
    const callbacks = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const job = mod.createJob(mod.parseOptions(raw), db, callbacks satisfies JobCallbacks);
    return { job, callbacks, ...drive(job, callbacks) };
  }

  function drive(job: Job, callbacks: Record<keyof JobCallbacks, ReturnType<typeof vi.fn>>) {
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
    return { finished };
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

  beforeEach(() => {
    db = createTestDb();
    libraryId = createLibrary(db, 'lib', ROOT);
    cat = taggingOps.createTag(db, { alias: 'cat', libraryId });
    ocr = taggingOps.createTag(db, { alias: 'ocr', libraryId });
    year = taggingOps.createTag(db, { alias: 'year', libraryId });
    taggingOps.addAlias(db, cat, 'kitty', libraryId);
    saveLlmSettings(db, {
      baseUrl: 'http://llm.test/v1',
      model: 'gemma',
      apiKey: '',
      timeoutSeconds: 30,
      maxConcurrentRequests: 1,
    });
    requests = [];
    respond = () => reply([]);
    const scan = new LibraryScanModule({ fs });
    const callbacks = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const job = scan.createJob(scan.parseOptions({ libraryId }), db, callbacks);
    while (!callbacks.jobComplete.mock.calls.length) job.execute();
  });

  describe('parseOptions', () => {
    const parse = (extra: Record<string, unknown>) => () =>
      module().parseOptions({ ...options(), ...extra });

    it('accepts valid options', () => {
      expect(parse({ maxImageSize: 512 })()).toMatchObject({
        maxImageSize: 512,
        prompt: 'You tag images.',
      });
    });
    it('rejects a bad prompt', () => {
      expect(parse({ prompt: '  ' })).toThrow('prompt');
      expect(parse({ prompt: 'x'.repeat(20_001) })).toThrow('prompt');
    });
    it('rejects bad tags', () => {
      expect(parse({ tags: [] })).toThrow('add_tag needs at least one tag');
      expect(parse({ tags: [{ tagId: 1 }, { tagId: 1 }] })).toThrow('repeat');
      expect(parse({ tags: [{ tagId: 1, hint: 'x'.repeat(2001) }] })).toThrow('hint');
    });
    it('accepts no tags when add_tag is off', () => {
      expect(parse({ tools: [], tags: [] })()).toMatchObject({ tools: [], tags: [] });
    });
    it('rejects bad tools', () => {
      expect(parse({ tools: ['delete_everything'] })).toThrow('tools');
      expect(parse({ tools: ['add_tag', 'add_tag'] })).toThrow('repeat');
      expect(parse({ tools: 'add_tag' })).toThrow('tools');
    });
    it('reads a saved auto-tag job: add_tag on, valueKind ignored', () => {
      const raw: Record<string, unknown> = {
        ...options(),
        tags: [{ tagId: 1, tagName: 'cat', valueKind: 'text' }],
      };
      delete raw.tools;
      expect(module().parseOptions(raw)).toMatchObject({
        tools: ['add_tag'],
        tags: [{ tagId: 1, tagName: 'cat' }],
      });
    });
    it('rejects maxImageSize out of range', () => {
      expect(parse({ maxImageSize: 100 })).toThrow('maxImageSize');
      expect(parse({ maxImageSize: 5000 })).toThrow('maxImageSize');
    });
    it('rejects an empty selection', () => {
      expect(parse({ selection: { directories: [], fileIds: [] } })).toThrow('empty');
    });
  });

  describe('createJob', () => {
    it('fails when no endpoint is set', () => {
      saveLlmSettings(db, {
        baseUrl: '',
        model: '',
        apiKey: '',
        timeoutSeconds: 30,
        maxConcurrentRequests: 1,
      });
      expect(() => run()).toThrow('The single turn LLM job needs an LLM endpoint');
    });
    it('fails when a tag is in another library', () => {
      const other = createLibrary(db, 'other', '/other');
      const foreign = taggingOps.createTag(db, { alias: 'foreign', libraryId: other });
      expect(() => run(options({ tags: [{ tagId: foreign }] }))).toThrow();
    });
  });

  it('sends the expected request', async () => {
    saveLlmSettings(db, {
      baseUrl: 'http://llm.test/v1',
      model: 'gemma',
      apiKey: 'sk-secret',
      timeoutSeconds: 30,
      maxConcurrentRequests: 1,
    });
    const { finished, callbacks } = run();
    await finished;
    expect(callbacks.jobComplete).toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    const first = requests[0]!;
    expect(first.url).toBe('http://llm.test/v1/chat/completions');
    expect((first.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret');
    expect(first.body.model).toBe('gemma');
    expect(first.body.tool_choice).toBe('auto');
    expect(first.body.messages[0]).toEqual({ role: 'system', content: 'You tag images.' });
    const parts = first.body.messages[1].content;
    expect(parts[0].text).toContain('File metadata:');
    expect(parts[0].text).toContain('"path": "a.png"');
    expect(parts[0].text).toContain('"width": 1600');
    expect(parts[0].text).toContain('- cat (aliases: kitty): A cat is visible');
    expect(parts[0].text).toContain('- ocr\n');
    expect(parts[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    const fn = first.body.tools[0].function;
    expect(fn.name).toBe('add_tag');
    expect(fn.parameters.properties.tag.enum).toEqual(['cat', 'kitty', 'ocr', 'year']);
    expect(fn.parameters.properties.value_type.enum).toEqual(['text', 'number', 'tag']);
    expect(fn.parameters.properties.unsure.type).toBe('boolean');
    expect(fn.parameters.required).toEqual(['tag']);
  });

  it('omits Authorization without a key', async () => {
    const { finished } = run();
    await finished;
    expect((requests[0]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('applies tool calls, repeats values, counts invalid calls, and skips non-images', async () => {
    respond = (n) =>
      n === 1
        ? reply([
            toolCall({ tag: 'kitty' }),
            toolCall({ tag: 'CAT' }),
            toolCall({ tag: 'ocr', value: 'hello' }),
            toolCall({ tag: 'ocr', value: 'hello', value_type: 'text' }),
            toolCall({ tag: 'year', value: '2020', value_type: 'number' }),
            toolCall({ tag: 'year', value: 2021 }),
            toolCall({ tag: 'year', value: 'abc', value_type: 'number' }),
            toolCall({ tag: 'ocr', value: 'cat', value_type: 'tag' }),
            toolCall({ tag: 'ocr', value: 'kitty', value_type: 'tag' }),
            toolCall({ tag: 'ocr', value: 'x', value_type: 'date' }),
            toolCall({ tag: 'dog' }),
            toolCall('{bad json'),
            toolCall({ tag: 'cat' }, 'apply_tag'),
          ])
        : reply([toolCall({ tag: 'ocr', unsure: true })]);
    const { finished, job } = run();
    await finished;
    const a = fileId('a.png');
    expect(tagIds(a)).toEqual([cat, ocr, year]);
    expect(db.prepare('SELECT text_value FROM file_tag_value_text').all()).toEqual([
      { text_value: 'hello' },
      { text_value: 'hello' },
    ]);
    expect(db.prepare('SELECT num_value FROM file_tag_value_number').all()).toEqual([
      { num_value: 2020 },
      { num_value: 2021 },
    ]);
    expect(db.prepare('SELECT ref_tag_id FROM file_tag_value_tag').all()).toEqual([
      { ref_tag_id: cat },
    ]);
    expect(tagIds(fileId('b.png'))).toEqual([ocr]);
    const status = job.status() as JobStatus & Record<string, any>;
    expect(status).toMatchObject({
      imagesSent: 2,
      filesTagged: 2,
      tagsApplied: 4,
      valuesApplied: 5,
      invalidToolCalls: 6,
      unsureApplications: 1,
      filesToReview: 1,
      skippedNotImage: 1,
      promptTokens: 20,
      completionTokens: 10,
      endpoint: { baseUrl: 'http://llm.test/v1', model: 'gemma' },
    });
    const applied = status.exchanges[0].applied as { outcome: string; reason?: string }[];
    expect(applied.map((x) => x.outcome)).toEqual([
      'applied',
      'duplicate',
      'applied',
      'applied',
      'applied',
      'applied',
      'invalid',
      'applied',
      'invalid',
      'invalid',
      'invalid',
      'invalid',
      'invalid',
    ]);
    expect(applied[8]!.reason).toContain('already references');
    expect(applied[12]!.reason).toBe('Unknown tool "apply_tag"');
    expect(status.exchanges[0].applied[7]).toMatchObject({ value: 'cat', valueType: 'tag' });
  });

  it('lists the files with unsure applications for review', async () => {
    respond = (n) =>
      n === 1
        ? reply([
            toolCall({ tag: 'cat', unsure: true }),
            toolCall({ tag: 'ocr', value: 'hi' }),
            toolCall({ tag: 'dog', unsure: true }),
          ])
        : reply([toolCall({ tag: 'year', value: '1999' })]);
    const { finished, job } = run();
    await finished;
    const status = job.status() as JobStatus & Record<string, any>;
    expect(status.unsureApplications).toBe(1);
    expect(status.filesToReview).toBe(1);
    expect(status.review).toEqual([
      {
        fileId: fileId('a.png'),
        path: 'a.png',
        entries: [
          {
            tool: 'add_tag',
            tag: 'cat',
            value: null,
            valueType: null,
            unsure: true,
            outcome: 'applied',
          },
        ],
      },
    ]);
    expect(status.exchanges[0].applied.map((x: { unsure: boolean }) => x.unsure)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('sends no tools when the run has none', async () => {
    const { finished, job } = run(options({ tools: [], tags: [] }));
    await finished;
    expect(requests[0]!.body.tools).toBeUndefined();
    expect(requests[0]!.body.tool_choice).toBeUndefined();
    expect(requests[0]!.body.messages[1].content[0].text).not.toContain('Tags you can use');
    const status = job.status() as JobStatus & Record<string, any>;
    expect(status.exchanges[0].note).toBe('no tools in this run');
  });

  it('redacts the image in the status and keeps the key out', async () => {
    saveLlmSettings(db, {
      baseUrl: 'http://llm.test/v1',
      model: 'gemma',
      apiKey: 'sk-secret',
      timeoutSeconds: 30,
      maxConcurrentRequests: 1,
    });
    const { finished, job } = run();
    await finished;
    const text = JSON.stringify(job.status());
    expect(text).not.toContain('sk-secret');
    expect(text).not.toContain('base64');
    expect(text).toContain('[image: 640x480 JPEG, 2 KB]');
  });

  it('logs a reply with no tool calls', async () => {
    respond = () => reply(undefined);
    const { finished, job } = run();
    await finished;
    const status = job.status() as JobStatus & Record<string, any>;
    expect(status.exchanges[0].note).toBe('no tool calls');
    expect(status.filesTagged).toBe(0);
  });

  it('counts an unreadable image', async () => {
    vi.mocked(loadImage).mockRejectedValueOnce(new Error('bad image'));
    const { finished, job } = run();
    await finished;
    expect(job.status()).toMatchObject({ unreadableImages: 1, imagesSent: 1 });
  });

  it('fails after three request errors in a row', async () => {
    respond = () => new Response('boom', { status: 500 });
    fs.tree['c.png'] = 'c';
    fs.tree['d.png'] = 'd';
    const scan = new LibraryScanModule({ fs });
    const cb = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const scanJob = scan.createJob(scan.parseOptions({ libraryId }), db, cb);
    while (!cb.jobComplete.mock.calls.length) scanJob.execute();
    const { finished, callbacks, job } = run();
    await finished;
    delete fs.tree['c.png'];
    delete fs.tree['d.png'];
    expect(callbacks.jobFailed).toHaveBeenCalledTimes(1);
    expect(String(callbacks.jobFailed.mock.calls[0]![0])).toContain('500');
    expect(job.status()).toMatchObject({ requestErrors: 3, state: 'error' });
  });

  it('resets the error count after a good reply', async () => {
    respond = (n) => (n === 1 ? new Response('boom', { status: 500 }) : reply([]));
    const { finished, callbacks, job } = run();
    await finished;
    expect(callbacks.jobComplete).toHaveBeenCalled();
    expect(job.status()).toMatchObject({ requestErrors: 1, imagesSent: 2 });
  });

  it('applies nothing for a response that arrives after a halt', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    respond = async () => {
      await gate;
      return reply([toolCall({ tag: 'cat' })]);
    };
    const { job, callbacks } = run();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    job.halt?.();
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(tagIds(fileId('a.png'))).toEqual([]);
    expect(callbacks.jobComplete).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.init.signal?.aborted).toBe(true);
  });

  it('runs up to maxConcurrentRequests requests at the same time', async () => {
    const extra = ['c.png', 'd.png', 'e.png'];
    for (const name of extra) fs.tree[name] = name;
    const scan = new LibraryScanModule({ fs });
    const cb = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const scanJob = scan.createJob(scan.parseOptions({ libraryId }), db, cb);
    while (!cb.jobComplete.mock.calls.length) scanJob.execute();
    for (const name of extra) delete fs.tree[name];
    saveLlmSettings(db, {
      baseUrl: 'http://llm.test/v1',
      model: 'gemma',
      apiKey: '',
      timeoutSeconds: 30,
      maxConcurrentRequests: 3,
    });
    let open = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    respond = async () => {
      open++;
      most = Math.max(most, open);
      await new Promise<void>((r) => gates.push(r));
      open--;
      return reply([toolCall({ tag: 'cat' })]);
    };
    const { finished, callbacks, job } = run();
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(requests).toHaveLength(3);
    expect(callbacks.jobComplete).not.toHaveBeenCalled();
    while (!callbacks.jobComplete.mock.calls.length) {
      gates.shift()?.();
      await new Promise((r) => setTimeout(r, 5));
    }
    await finished;
    expect(most).toBe(3);
    expect(requests).toHaveLength(5);
    expect(job.status()).toMatchObject({ imagesSent: 5, filesTagged: 5, tagsApplied: 5 });
  });

  it('processes a selected file once even if a directory also holds it', async () => {
    const { finished } = run(
      options({
        selection: {
          directories: ['.'],
          fileIds: [fileId('a.png')],
          ignorePaths: [],
          query: null,
        },
      }),
    );
    await finished;
    expect(requests).toHaveLength(2);
  });

  it('reads directory contents from the database and filters them with the query', async () => {
    fs.tree['unscanned.png'] = 'u';
    taggingOps.tagFile(db, fileId('b.png'), cat, libraryId);
    const { finished } = run(
      options({ selection: { directories: ['.'], fileIds: [], ignorePaths: [], query: 'cat' } }),
    );
    await finished;
    delete fs.tree['unscanned.png'];
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body.messages[1].content[0].text).toContain('"path": "b.png"');
  });
});

describe('tool helpers', () => {
  it('names duplicates with the tag id and finds tags by name or alias', () => {
    const choices = buildTagChoices([
      { tagId: 1, name: 'x', aliases: ['x', 'shared'] },
      { tagId: 2, name: 'x', aliases: ['x', 'shared', 'ex'] },
      { tagId: 3, name: 'y' },
    ]);
    expect(choices.map((c) => c.name)).toEqual(['x (#1)', 'x (#2)', 'y']);
    const resolve = buildTagResolver(choices);
    expect(resolve('x (#2)')).toMatchObject({ choice: { tagId: 2 } });
    expect(resolve(' EX ')).toMatchObject({ choice: { tagId: 2 } });
    expect(resolve('Y')).toMatchObject({ choice: { tagId: 3 } });
    expect(resolve('shared')).toEqual({ error: '"shared" names more than one tag' });
    expect(resolve('z')).toEqual({ error: 'The tag is not in the list' });
    const tool = buildAddTagTool(choices);
    expect(tool.function.parameters).toMatchObject({
      properties: { tag: { enum: ['x (#1)', 'shared', 'x (#2)', 'ex', 'y'] } },
    });
  });
});
