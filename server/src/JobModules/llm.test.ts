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
import LlmModule, {
  DEFAULT_TOOL_DESCRIPTIONS,
  buildTagChoices,
  buildTagResolver,
  buildToolDefinitions,
  finalTurnMessage,
  resolveRunTags,
  type LlmOptions,
  type ImageLoader,
} from './llm.ts';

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

describe('LlmModule', () => {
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
  const module = () => new LlmModule({ llmClient: createLlmClient(fetchFn), loadImage });

  const options = (extra: Partial<LlmOptions> = {}) => ({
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
      expect(parse({ tags: 'cat' })).toThrow('tags');
      expect(parse({ tags: [{ tagId: 1 }, { tagId: 1 }] })).toThrow('repeat');
      expect(parse({ tags: [{ tagId: 1, hint: 'x'.repeat(2001) }] })).toThrow('hint');
      expect(parse({ tags: [{ tagId: 1, recursive: 'yes' }] })).toThrow('recursive');
    });
    it('keeps a true recursive and drops a false one', () => {
      expect(
        parse({
          tags: [
            { tagId: 1, recursive: true },
            { tagId: 2, recursive: false },
          ],
        })().tags,
      ).toEqual([{ tagId: 1, recursive: true }, { tagId: 2 }]);
    });
    it('accepts no tags', () => {
      expect(parse({ tools: [], tags: [] })()).toMatchObject({ tools: [], tags: [] });
      expect(parse({ tags: [] })()).toMatchObject({ tools: ['add_tag'], tags: [] });
    });
    it('reads tool descriptions and drops the empty ones', () => {
      expect(parse({ toolDescriptions: { add_tag: ' Tag it. ', get_tag: '  ' } })()).toMatchObject({
        toolDescriptions: { add_tag: 'Tag it.' },
      });
      expect(parse({ toolDescriptions: { get_tag: '' } })()).not.toHaveProperty('toolDescriptions');
      expect(parse({ toolDescriptions: { other: 'x' } })).toThrow('toolDescriptions');
      expect(parse({ toolDescriptions: { add_tag: 3 } })).toThrow('string');
      expect(parse({ toolDescriptions: { add_tag: 'x'.repeat(4001) } })).toThrow('at most');
      expect(parse({ toolDescriptions: [] })).toThrow('object');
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
    it('reads maxTurns, with 1 as the default', () => {
      expect(parse({})()).toMatchObject({ maxTurns: 1 });
      expect(parse({ maxTurns: 5 })()).toMatchObject({ maxTurns: 5 });
      expect(parse({ maxTurns: 0 })).toThrow('maxTurns');
      expect(parse({ maxTurns: 21 })).toThrow('maxTurns');
      expect(parse({ maxTurns: 1.5 })).toThrow('maxTurns');
    });
    it('accepts the new tools and needs two turns for get_tag', () => {
      expect(
        parse({ tools: ['add_tag', 'get_tag', 'recommend_tag'], maxTurns: 2 })(),
      ).toMatchObject({ tools: ['add_tag', 'get_tag', 'recommend_tag'] });
      expect(parse({ tools: ['get_tag'], maxTurns: 1 })).toThrow('get_tag needs maxTurns');
      expect(parse({ tools: ['recommend_tag'], tags: [] })()).toMatchObject({
        tools: ['recommend_tag'],
      });
    });
    it('rejects an empty selection', () => {
      expect(parse({ selection: { directories: [], fileIds: [] } })).toThrow('empty');
    });
  });

  describe('resolveRunTags', () => {
    let animals: number;
    let tabby: number;
    beforeEach(() => {
      //animals (category) > cat > tabby; animals > dog.
      animals = taggingOps.createTag(db, { alias: 'animals', libraryId, isCategory: true });
      taggingOps.createParentTagValue(db, cat, animals);
      tabby = taggingOps.createTag(db, { alias: 'tabby', libraryId, parentId: cat });
      taggingOps.createTag(db, { alias: 'dog', libraryId, parentId: animals });
    });
    const resolve = (entries: Parameters<typeof resolveRunTags>[2]) =>
      resolveRunTags(db, libraryId, entries).map((tag) => [tag.name, tag.hint]);

    it('expands a recursive entry and strips the categories', () => {
      expect(resolve([{ tagId: animals, recursive: true, hint: 'h' }])).toEqual([
        ['cat', 'h'],
        ['dog', 'h'],
        ['tabby', 'h'],
      ]);
      expect(resolve([{ tagId: cat, recursive: true }])).toEqual([
        ['cat', undefined],
        ['tabby', undefined],
      ]);
    });
    it('keeps a category entry without recursive', () => {
      expect(resolve([{ tagId: animals }])).toEqual([['animals', undefined]]);
    });
    it('gives each tag one time, and the entry without recursive wins', () => {
      expect(
        resolve([
          { tagId: animals, recursive: true, hint: 'animal' },
          { tagId: tabby, hint: 'striped' },
        ]),
      ).toEqual([
        ['tabby', 'striped'],
        ['cat', 'animal'],
        ['dog', 'animal'],
      ]);
    });
    it('reads the aliases of each tag', () => {
      expect(resolveRunTags(db, libraryId, [{ tagId: animals, recursive: true }])[0]).toEqual({
        tagId: cat,
        name: 'cat',
        aliases: ['cat', 'kitty'],
      });
    });
    it('sends the expanded tags to the model', async () => {
      const { finished } = run(options({ tags: [{ tagId: cat, recursive: true }] }));
      await finished;
      const parts = requests[0]!.body.messages[1].content;
      const listed = JSON.parse(parts[0].text.slice(parts[0].text.indexOf('{'))).tags;
      expect(listed.map((tag: { name: string }) => tag.name)).toEqual(['cat', 'tabby']);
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
      expect(() => run()).toThrow('The LLM job needs an LLM endpoint');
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
    expect(parts[0].text).toMatch(/^Tags you can use:\n\{/);
    const listed = JSON.parse(parts[0].text.slice(parts[0].text.indexOf('{'))).tags;
    expect(listed[0]).toMatchObject({
      name: 'cat',
      aliases: ['kitty'],
      hint: 'A cat is visible',
      addTagName: 'cat',
    });
    expect(listed[1]).not.toHaveProperty('hint');
    expect(parts[1].text).toContain('File metadata:');
    expect(parts[1].text).toContain('"path": "a.png"');
    expect(parts[1].text).toContain('"width": 1600');
    expect(parts[2].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    const fn = first.body.tools[0].function;
    expect(fn.name).toBe('add_tag');
    expect(fn.parameters.properties.tag.enum).toBeUndefined();
    expect(fn.description).toBe(DEFAULT_TOOL_DESCRIPTIONS.add_tag);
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

  it('puts the get_tag data of each tag of the run in the first message', async () => {
    taggingOps.updateTag(db, cat, libraryId, { wikiText: 'Small and furry' });
    const kitten = taggingOps.createTag(db, { alias: 'kitten', libraryId });
    taggingOps.createParentTagValue(db, kitten, cat);
    const { finished } = run();
    await finished;
    const parts = requests[0]!.body.messages[1].content;
    const json = parts[0].text.slice(parts[0].text.indexOf('{'));
    const details = JSON.parse(json).tags;
    expect(details.map((t: { name: string }) => t.name)).toEqual(['cat', 'ocr', 'year']);
    expect(details[0]).toMatchObject({
      wiki: 'Small and furry',
      children: ['kitten'],
      addTagName: 'cat',
    });
  });

  it('sends no tools when the run has none', async () => {
    const { finished, job } = run(options({ tools: [], tags: [] }));
    await finished;
    expect(requests[0]!.body.tools).toBeUndefined();
    expect(requests[0]!.body.tool_choice).toBeUndefined();
    expect(requests[0]!.body.messages[1].content).toHaveLength(2);
    expect(requests[0]!.body.messages[1].content[0].text).toContain('File metadata:');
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

  it('logs the reasoning from a `reasoning` field', async () => {
    respond = () => reply(undefined, { reasoning: 'A cat sits.' });
    const { finished, job } = run();
    await finished;
    const status = job.status() as JobStatus & Record<string, any>;
    expect(status.exchanges[0].response.reasoning_content).toBe('A cat sits.');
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

  describe('turns', () => {
    const onlyA = () =>
      options({
        selection: { directories: [], fileIds: [fileId('a.png')], ignorePaths: [], query: null },
      });

    it('sends the tool results back until the model calls no tool', async () => {
      respond = (n) =>
        n === 1
          ? reply([{ ...toolCall({ alias: 'KITTY' }, 'get_tag'), id: 'look' }])
          : n === 2
            ? reply([toolCall({ tag: 'cat' }), toolCall({ tag: 'dog' })])
            : reply(undefined);
      const { finished, job } = run({
        ...onlyA(),
        tools: ['add_tag', 'get_tag'],
        maxTurns: 5,
      });
      await finished;
      expect(requests).toHaveLength(3);
      const second = requests[1]!.body.messages;
      expect(second).toHaveLength(4);
      expect(second[2]).toMatchObject({
        role: 'assistant',
        tool_calls: [{ id: 'look', type: 'function', function: { name: 'get_tag' } }],
      });
      expect(second[3]).toMatchObject({ role: 'tool', tool_call_id: 'look' });
      const lookup = JSON.parse(second[3].content);
      expect(lookup.tags).toEqual([
        {
          name: 'cat',
          aliases: ['kitty'],
          isCategory: false,
          parents: [],
          children: [],
          relationships: [],
          wiki: '',
          fileCount: 0,
          addTagName: 'cat',
        },
      ]);
      const third = requests[2]!.body.messages;
      expect(third.slice(5).map((m: { content: string }) => m.content)).toEqual([
        'The tag was added.',
        'Error: No tag in the library has this name or alias',
      ]);
      expect(third[4].tool_calls.map((c: { id: string }) => c.id)).toEqual(['call_1', 'call_1']);
      expect(tagIds(fileId('a.png'))).toEqual([cat]);
      const status = job.status() as JobStatus & Record<string, any>;
      expect(status).toMatchObject({
        imagesSent: 1,
        requestsSent: 3,
        tagLookups: 1,
        tagsApplied: 1,
        invalidToolCalls: 1,
        filesTagged: 1,
      });
      expect(status.exchanges.map((e: { turn: number }) => e.turn)).toEqual([1, 2, 3]);
      expect(status.exchanges[1].request.messages).toEqual([
        expect.objectContaining({ role: 'tool', tool_call_id: 'look' }),
      ]);
      expect(status.exchanges[2].note).toBe('no tool calls');
      expect(status.exchanges[1].results).toEqual([
        'The tag was added.',
        'Error: No tag in the library has this name or alias',
      ]);
      expect(JSON.parse(status.exchanges[0].results[0]).tags[0].name).toBe('cat');
    });

    it('stops at maxTurns', async () => {
      respond = () => reply([toolCall({ tag: 'cat' })]);
      const { finished, job } = run({ ...onlyA(), maxTurns: 2 });
      await finished;
      expect(requests).toHaveLength(2);
      const status = job.status() as JobStatus & Record<string, any>;
      expect(status.turnLimitReached).toBe(1);
      expect(status.exchanges[1].note).toBe('turn limit reached');
    });

    it('tells the model in a user message that the last turn is the final turn', async () => {
      respond = () => reply([toolCall({ tag: 'cat' })]);
      const { finished, job } = run({ ...onlyA(), tools: ['add_tag', 'get_tag'], maxTurns: 3 });
      await finished;
      const roles = (n: number) =>
        requests[n]!.body.messages.map((m: { role: string }) => m.role) as string[];
      expect(roles(0)).toEqual(['system', 'user']);
      expect(roles(1)).toEqual(['system', 'user', 'assistant', 'tool']);
      expect(roles(2).filter((r) => r === 'system')).toHaveLength(1);
      const last = requests[2]!.body.messages.at(-1);
      expect(last).toEqual({ role: 'user', content: finalTurnMessage(['add_tag', 'get_tag']) });
      expect(last.content).toContain('This is the final turn');
      const status = job.status() as JobStatus & Record<string, any>;
      expect(status.exchanges[2].request.messages.at(-1)).toEqual(last);
    });

    it('sends no final-turn message with 1 turn', async () => {
      const { finished } = run(onlyA());
      await finished;
      expect(requests[0]!.body.messages.map((m: { role: string }) => m.role)).toEqual([
        'system',
        'user',
      ]);
    });

    it('names only the tools of the run in the final-turn message', () => {
      expect(finalTurnMessage(['add_tag', 'recommend_tag', 'get_tag'])).toBe(
        'This is the final turn. No tool results come back after this reply. Make all the ' +
          'add_tag and recommend_tag calls that you still need now, in this reply. A get_tag ' +
          'call now gives you nothing.',
      );
      expect(finalTurnMessage(['get_tag'])).not.toContain('Make all');
    });

    it('gives each call an id when the reply has none', async () => {
      respond = (n) =>
        n === 1 ? reply([{ function: toolCall({ tag: 'cat' }).function }]) : reply([]);
      const { finished } = run({ ...onlyA(), maxTurns: 2 });
      await finished;
      const messages = requests[1]!.body.messages;
      expect(messages[2].tool_calls[0].id).toBe('call_1_0');
      expect(messages[3].tool_call_id).toBe('call_1_0');
    });

    it('reports a get_tag alias that no tag has', async () => {
      respond = (n) => (n === 1 ? reply([toolCall({ alias: 'dog' }, 'get_tag')]) : reply([]));
      const { finished } = run({ ...onlyA(), tools: ['get_tag'], tags: [], maxTurns: 2 });
      await finished;
      expect(requests[1]!.body.messages[3].content).toBe(
        'Error: No tag in the library has this name or alias',
      );
    });

    it('adds a tag of the library that is not in the list', async () => {
      const dog = taggingOps.createTag(db, { alias: 'dog', libraryId });
      taggingOps.addAlias(db, dog, 'Hound', libraryId);
      respond = (n) =>
        n === 1 ? reply([toolCall({ tag: 'hound', value: 'Cat', value_type: 'tag' })]) : reply([]);
      const { finished } = run({
        ...onlyA(),
        tags: [],
        toolDescriptions: { add_tag: 'Tag the file.' },
      });
      await finished;
      expect(requests[0]!.body.tools[0].function.description).toBe('Tag the file.');
      expect(tagIds(fileId('a.png'))).toContain(dog);
      const instances = taggingOps.getFileInstances(db, [fileId('a.png')], libraryId);
      const onDog = instances.get(fileId('a.png'))!.find((i) => i.tagId === dog)!;
      expect(onDog.values).toEqual([expect.objectContaining({ kind: 'tag', refTagId: cat })]);
    });

    it('finds a tag that is not in the list', async () => {
      const dog = taggingOps.createTag(db, { alias: 'dog', libraryId, wikiText: 'A [[cat]] foe' });
      taggingOps.createParentTagValue(db, dog, year);
      const corgi = taggingOps.createTag(db, { alias: 'corgi', libraryId });
      taggingOps.createParentTagValue(db, corgi, dog);
      taggingOps.createTextTagValue(db, dog, ocr, 'woof');
      taggingOps.createRefTagValue(db, dog, year, cat);
      respond = (n) => (n === 1 ? reply([toolCall({ alias: 'Dog' }, 'get_tag')]) : reply([]));
      const { finished } = run({ ...onlyA(), tools: ['get_tag'], tags: [], maxTurns: 2 });
      await finished;
      expect(JSON.parse(requests[1]!.body.messages[3].content).tags).toEqual([
        expect.objectContaining({
          name: 'dog',
          parents: ['year'],
          children: ['corgi'],
          relationships: [
            { tag: 'cat' },
            { tag: 'ocr', values: ['woof'] },
            { tag: 'year', values: ['cat'] },
          ],
          wiki: 'A [[cat]] foe',
          addTagName: 'dog',
        }),
      ]);
    });
  });

  describe('recommend_tag', () => {
    it('collects recommendations by name and skips names that exist', async () => {
      respond = (n) =>
        n === 1
          ? reply([
              toolCall({ name: 'Corgi', description: 'A breed of [[dog]].' }, 'recommend_tag'),
              toolCall({ name: 'Kitty', description: 'exists' }, 'recommend_tag'),
              toolCall({ name: 'empty', description: ' ' }, 'recommend_tag'),
            ])
          : reply([
              toolCall({ name: 'corgi', description: 'Other text' }, 'recommend_tag'),
              toolCall({ name: 'Sunset', description: 'Evening light' }, 'recommend_tag'),
            ]);
      const { finished, job } = run(options({ tools: ['recommend_tag'], tags: [] }));
      await finished;
      const status = job.status() as JobStatus & Record<string, any>;
      expect(status.tagsRecommended).toBe(2);
      expect(status.invalidToolCalls).toBe(1);
      expect(status.filesTagged).toBe(0);
      expect(status.recommendations).toEqual([
        {
          name: 'Corgi',
          description: 'A breed of [[dog]].',
          count: 2,
          files: [
            { fileId: fileId('a.png'), path: 'a.png' },
            { fileId: fileId('b.png'), path: 'b.png' },
          ],
        },
        {
          name: 'Sunset',
          description: 'Evening light',
          count: 1,
          files: [{ fileId: fileId('b.png'), path: 'b.png' }],
        },
      ]);
      expect(status.exchanges[0].applied.map((a: { outcome: string }) => a.outcome)).toEqual([
        'recommended',
        'duplicate',
        'invalid',
      ]);
      expect(status.exchanges[0].applied[0]).toMatchObject({
        tool: 'recommend_tag',
        tag: 'Corgi',
        description: 'A breed of [[dog]].',
      });
      expect(db.prepare(`SELECT COUNT(*) AS n FROM tags`).get()).toEqual({ n: 3 });
    });

    it('describes the [[tag]] format in the tool', async () => {
      const { finished } = run(options({ tools: ['recommend_tag'], tags: [] }));
      await finished;
      const fn = requests[0]!.body.tools[0].function;
      expect(fn.name).toBe('recommend_tag');
      expect(fn.description).toContain('[[tag name]]');
      expect(fn.parameters.required).toEqual(['name', 'description']);
    });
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
    expect(requests[0]!.body.messages[1].content[1].text).toContain('"path": "b.png"');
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
    expect(resolve('z')).toEqual({ error: 'No tag in the library has this name or alias' });
  });

  it('looks in the library when the run has no tag with the text', () => {
    const choices = buildTagChoices([{ tagId: 1, name: 'x' }]);
    const inLibrary = (text: string) =>
      text === 'z' ? [{ tagId: 9, name: 'zed', aliases: [] }] : text === 'two' ? twoTags : [];
    const twoTags = [
      { tagId: 7, name: 'a', aliases: [] },
      { tagId: 8, name: 'b', aliases: [] },
    ];
    const resolve = buildTagResolver(choices, inLibrary);
    expect(resolve('X')).toMatchObject({ choice: { tagId: 1 } });
    expect(resolve('z')).toMatchObject({ choice: { tagId: 9, name: 'zed' } });
    expect(resolve('two')).toEqual({ error: '"two" names more than one tag' });
  });

  it('builds the tools with the default or the given description', () => {
    const tools = buildToolDefinitions(['get_tag', 'add_tag'], { add_tag: 'Tag it.' });
    expect(tools.map((t) => t.function.name)).toEqual(['get_tag', 'add_tag']);
    expect(tools[0]!.function.description).toBe(DEFAULT_TOOL_DESCRIPTIONS.get_tag);
    expect(tools[1]!.function.description).toBe('Tag it.');
  });
});
