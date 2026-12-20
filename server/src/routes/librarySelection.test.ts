import Path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as libOps from '../db/library_operations.ts';
import * as tagOps from '../db/tagging_operations.ts';
import { createTestApp, loginTestUser, seedFile, seedLocation } from '../test/helpers.ts';

describe('library selection routes', () => {
  const { app, db } = createTestApp();
  let alice: string;
  let carol: string; //viewer
  let libA: number;
  let ids: Record<string, number>;
  let cat: number;
  let dog: number;
  let foreign: number;

  const post = (path: string, body: object, cookie = alice) =>
    request(app).post(`/api/libraries/${libA}${path}`).set('Cookie', cookie).send(body);
  const hasTag = (fileId: number, tagId: number) =>
    tagOps
      .getFileInstances(db, [fileId], libA)
      .get(fileId)
      ?.some((i) => i.tagId === tagId) ?? false;

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const c = await loginTestUser(app, db, { username: 'carol', email: 'carol@example.com' });
    alice = a.cookie;
    carol = c.cookie;
    libA = libOps.createLibrary(db, 'A', '/data/a');
    const libB = libOps.createLibrary(db, 'B', '/data/b');
    libOps.addMember(db, libA, a.user.id, 'owner');
    libOps.addMember(db, libA, c.user.id, 'viewer');
    ids = {};
    for (const api of ['p/a.png', 'p/b.png', 'q/c.png']) {
      ids[api] = seedFile(db, {
        libraryId: libA,
        path: Path.join(...api.split('/')),
        hash: `h-${api}`,
        metadata: null,
      });
    }
    cat = tagOps.createTag(db, { alias: 'cat', libraryId: libA });
    tagOps.tagFile(db, ids['p/a.png']!, cat, libA);
    foreign = tagOps.createTag(db, { alias: 'x', libraryId: libB });
    dog = tagOps.createTag(db, { alias: 'dog', libraryId: libA });
  });
  afterAll(() => db.close());

  describe('POST /tag-counts', () => {
    let bird: number;
    beforeAll(() => {
      bird = tagOps.createTag(db, { alias: 'bird', libraryId: libA });
      tagOps.tagFile(db, ids['p/b.png']!, bird, libA);
      tagOps.tagFile(db, ids['q/c.png']!, bird, libA);
    });

    it('counts the tags on the files that match a query', async () => {
      const all = await post('/tag-counts', { query: '' });
      expect(all.status).toBe(200);
      expect(all.body.counts[bird]).toBe(2);
      expect(all.body.counts[foreign]).toBeUndefined();
      const some = await post('/tag-counts', { query: 'bird not cat' });
      expect(some.body.counts[bird]).toBe(2);
      expect(some.body.counts[cat]).toBeUndefined();
    });

    it('counts the tags of a selection', async () => {
      const res = await post('/tag-counts', {
        selection: { directories: ['p'], fileIds: [ids['q/c.png']] },
      });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(res.body.truncated).toBe(false);
      expect(res.body.counts[bird]).toBe(2);
      const folder = await post('/tag-counts', { selection: { directories: ['q'] } });
      expect(folder.body.counts[bird]).toBe(1);
      expect(folder.body.counts[cat]).toBeUndefined();
    });

    it('rejects bad input and lets a viewer read', async () => {
      expect((await post('/tag-counts', { query: '(' })).status).toBe(400);
      expect((await post('/tag-counts', { query: 3 })).status).toBe(400);
      expect((await post('/tag-counts', { selection: {} })).status).toBe(400);
      expect((await post('/tag-counts', { query: '' }, carol)).status).toBe(200);
    });
  });

  describe('POST /selection/resolve', () => {
    it('counts and lists the files of a folder', async () => {
      const res = await post('/selection/resolve', {
        selection: { directories: ['p'] },
        limit: 1,
      });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      expect(res.body.files).toHaveLength(1);
      expect(res.body.files[0].fileId).toBe(ids['p/a.png']);
    });

    it('applies the query to folders only and accepts the root as ""', async () => {
      const res = await post('/selection/resolve', {
        selection: { directories: [''], fileIds: [ids['q/c.png']], query: 'cat' },
        limit: 0,
      });
      expect(res.body).toEqual({ total: 2, files: [] });
    });

    it('rejects bad input', async () => {
      const bad = async (body: object) => (await post('/selection/resolve', body)).status;
      expect(await bad({ selection: { directories: ['../x'] }, limit: 1 })).toBe(400);
      expect(await bad({ selection: { directories: ['p'] }, limit: 5001 })).toBe(400);
      expect(await bad({ selection: { directories: ['p'] } })).toBe(400);
      expect(await bad({ selection: {}, limit: 1 })).toBe(400);
      expect(await bad({ selection: { directories: ['p'], query: '(' }, limit: 1 })).toBe(400);
    });

    it('lets a viewer read', async () => {
      const res = await post(
        '/selection/resolve',
        { selection: { fileIds: [1] }, limit: 0 },
        carol,
      );
      expect(res.status).toBe(200);
    });
  });

  describe('POST /selection/batch', () => {
    it('tags and untags a selection in one call', async () => {
      const res = await post('/selection/batch', {
        selection: { directories: ['p'] },
        ops: [{ op: 'tag', tagId: dog }],
      });
      expect(res.body).toEqual({ fileCount: 2 });
      expect(hasTag(ids['p/a.png']!, dog)).toBe(true);
      expect(hasTag(ids['p/b.png']!, dog)).toBe(true);
      const undo = await post('/selection/batch', {
        selection: { directories: ['p'], query: 'cat' },
        ops: [{ op: 'untag', tagId: dog }],
      });
      expect(undo.body).toEqual({ fileCount: 1 });
      expect(hasTag(ids['p/a.png']!, dog)).toBe(false);
      expect(hasTag(ids['p/b.png']!, dog)).toBe(true);
    });

    it('adds values once and tags the files first', async () => {
      const note = tagOps.createTag(db, { alias: 'note', libraryId: libA });
      const selection = { fileIds: [ids['q/c.png']!] };
      const ops = [
        { op: 'addValue', tagId: note, value: { kind: 'text', text: 'abc' } },
        { op: 'addValue', tagId: note, value: { kind: 'text', text: 'efg' } },
        { op: 'addValue', tagId: note, value: { kind: 'number', number: 5 } },
        { op: 'addValue', tagId: note, value: { kind: 'tag', refTagId: cat } },
      ];
      expect((await post('/selection/batch', { selection, ops })).body).toEqual({ fileCount: 1 });
      expect((await post('/selection/batch', { selection, ops })).status).toBe(200);
      const instance = tagOps
        .getFileInstances(db, [ids['q/c.png']!], libA)
        .get(ids['q/c.png']!)
        ?.find((i) => i.tagId === note);
      expect(instance?.values).toHaveLength(4);
      expect(hasTag(ids['q/c.png']!, cat)).toBe(true);
    });

    it('rejects other ops, foreign tags and viewers', async () => {
      const selection = { directories: ['p'] };
      const clear = { op: 'clearValues', tagId: dog };
      expect((await post('/selection/batch', { selection, ops: [clear] })).status).toBe(400);
      const foreignRef = { op: 'addValue', tagId: dog, value: { kind: 'tag', refTagId: foreign } };
      expect((await post('/selection/batch', { selection, ops: [foreignRef] })).status).toBe(404);
      expect(
        (await post('/selection/batch', { selection, ops: [{ op: 'tag', tagId: foreign }] }))
          .status,
      ).toBe(404);
      expect(
        (await post('/selection/batch', { selection, ops: [{ op: 'tag', tagId: dog }] }, carol))
          .status,
      ).toBe(403);
    });
  });

  describe('files with several locations', () => {
    let multi: number;
    let other: number;

    beforeAll(() => {
      multi = seedFile(db, {
        libraryId: libA,
        path: Path.join('g', 'p.png'),
        hash: 'h-gp',
        metadata: null,
      });
      seedLocation(db, multi, {
        libraryId: libA,
        path: Path.join('g', 'm.png'),
        hash: 'h-gm',
        metadata: null,
      });
      other = seedFile(db, {
        libraryId: libA,
        path: Path.join('g', 'o.png'),
        hash: 'h-go',
        metadata: null,
      });
    });

    it('tags each file one time, not each location', async () => {
      const t = tagOps.createTag(db, { alias: 'grouped', libraryId: libA });
      const res = await post('/selection/batch', {
        selection: { directories: ['g'], fileIds: [multi] },
        ops: [{ op: 'tag', tagId: t }],
      });
      expect(res.body).toEqual({ fileCount: 2 });
      expect(hasTag(multi, t)).toBe(true);
      expect(hasTag(other, t)).toBe(true);
      expect(tagOps.getTag(db, t)!.file_count).toBe(2);
    });

    it('resolves to file ids without duplicates', async () => {
      const res = await post('/selection/resolve', {
        selection: { directories: ['g'] },
        limit: 10,
      });
      expect(
        (res.body.files as { fileId: number }[]).map((f) => f.fileId).sort((x, y) => x - y),
      ).toEqual([multi, other].sort((x, y) => x - y));
    });
  });
});
