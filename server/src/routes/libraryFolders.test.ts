import Path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFile, createLocation, locationMetadata } from '../db/file_operations.ts';
import { mergeFiles } from '../db/merge_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as tagOps from '../db/tagging_operations.ts';
import { openDatabase } from '../db/index.ts';
import { createServices } from '../services/index.ts';
import { PreviewService, type PreviewGenerator } from '../services/previewService.ts';
import { createTestApp, createTestDb, loginTestUser } from '../test/helpers.ts';

describe('library folder routes', () => {
  const { app, db } = createTestApp();
  let alice: string; //owner of A
  let carol: string; //viewer of A
  let bob: string; //owner of B, not a member of A
  let libA: number;
  let libB: number;
  let ids: Record<string, number>; //file ids in A, by API path
  let fileB: number;
  let cat: number;

  const base = () => `/api/libraries/${libA}`;
  const get = (path: string, cookie = alice) =>
    request(app).get(`${base()}${path}`).set('Cookie', cookie);
  const send = (method: 'put' | 'delete', path: string, body?: object, cookie = alice) =>
    request(app)[method](`${base()}${path}`).set('Cookie', cookie).send(body);

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const c = await loginTestUser(app, db, { username: 'carol', email: 'carol@example.com' });
    const b = await loginTestUser(app, db, { username: 'bob', email: 'bob@example.com' });
    alice = a.cookie;
    carol = c.cookie;
    bob = b.cookie;
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
    libOps.addMember(db, libA, a.user.id, 'owner');
    libOps.addMember(db, libA, c.user.id, 'viewer');
    libOps.addMember(db, libB, b.user.id, 'owner');

    ids = {};
    for (const api of ['photos/a.png', 'photos/b.jpg', 'photos/old/c.png', 'docs/d.txt', 'e.png']) {
      const stored = Path.join(...api.split('/'));
      const id = createFile(db, `hash-${api}`, 10);
      createLocation(db, stored, libA, id, locationMetadata(stored, 0, 0));
      ids[api] = id;
    }
    fileB = createFile(db, 'hash-b', 5);
    createLocation(db, 'other.png', libB, fileB);
    cat = tagOps.createTag(db, { alias: 'cat', libraryId: libA });
    tagOps.tagFile(db, ids['photos/old/c.png']!, cat, libA);
  });
  afterAll(() => db.close());

  describe('GET /folders', () => {
    it('lists the root', async () => {
      const res = await get('/folders');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ path: '', total: 3 });
      expect(res.body.entries).toEqual([
        {
          kind: 'directory',
          path: 'docs',
          name: 'docs',
          fileCount: 1,
          missingCount: 0,
          previewFileIds: [],
          pinned: false,
        },
        {
          kind: 'directory',
          path: 'photos',
          name: 'photos',
          fileCount: 3,
          missingCount: 0,
          previewFileIds: [ids['photos/a.png'], ids['photos/b.jpg']],
          pinned: false,
        },
        expect.objectContaining({
          kind: 'file',
          path: 'e.png',
          name: 'e.png',
          missing: false,
          file: expect.objectContaining({ fileId: ids['e.png'], path: 'e.png' }),
        }),
      ]);
      expect(res.body.entries[2].locationId).toBeTypeOf('number');
    });

    it('lists a subfolder in the API form and normalizes the path', async () => {
      const res = await get(`/folders?path=${encodeURIComponent('/photos//')}`);
      expect(res.status).toBe(200);
      expect(res.body.path).toBe('photos');
      expect(res.body.entries.map((e: { path: string }) => e.path)).toEqual([
        'photos/old',
        'photos/a.png',
        'photos/b.jpg',
      ]);
      const old = await get('/folders?path=photos/old');
      expect(old.body.entries[0]).toMatchObject({ path: 'photos/old/c.png', name: 'c.png' });
    });

    it('pages and filters', async () => {
      const page = await get('/folders?path=photos&limit=1&offset=1');
      expect(page.body).toMatchObject({ total: 3, entries: [{ path: 'photos/a.png' }] });
      const filtered = await get('/folders?q=cat');
      expect(filtered.body).toMatchObject({
        total: 1,
        entries: [{ path: 'photos', fileCount: 1 }],
      });
    });

    it('rejects a bad path, query, limit or offset', async () => {
      await get(`/folders?path=${encodeURIComponent('../x')}`).expect(400);
      await get('/folders?path=a&path=b').expect(400);
      await get(`/folders?q=${encodeURIComponent('(')}`).expect(400);
      await get('/folders?limit=x').expect(400);
      await get('/folders?offset=-1').expect(400);
      await get('/folders?limit=100000').expect(200);
    });

    it('returns 404 for an unknown folder and for a file path', async () => {
      const res = await get('/folders?path=nope');
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Folder not found' });
      await get('/folders?path=e.png').expect(404);
    });

    it('needs membership and a session', async () => {
      await get('/folders', bob).expect(404);
      await request(app).get(`${base()}/folders`).expect(401);
      await get('/folders', carol).expect(200);
    });

    it('does not show another library', async () => {
      const res = await request(app).get(`/api/libraries/${libB}/folders`).set('Cookie', bob);
      expect(res.body.entries).toMatchObject([{ path: 'other.png' }]);
    });
  });

  describe('primaryFileId of file entries', () => {
    it('is null with no merges and set for a member', async () => {
      const before = await get('/folders?path=photos');
      for (const e of before.body.entries.filter((x: { kind: string }) => x.kind === 'file')) {
        expect(e.primaryFileId).toBeNull();
      }
      const a = ids['photos/a.png']!;
      const b = ids['photos/b.jpg']!;
      mergeFiles(db, libA, [a, b], { primaryFileId: a });
      const res = await get('/folders?path=photos');
      const byPath = new Map(
        res.body.entries
          .filter((x: { kind: string }) => x.kind === 'file')
          .map((e: { path: string }) => [e.path, e]),
      );
      expect(byPath.get('photos/a.png')).toMatchObject({ primaryFileId: null });
      expect(byPath.get('photos/a.png')).toMatchObject({ file: { memberCount: 1 } });
      expect(byPath.get('photos/b.jpg')).toMatchObject({ primaryFileId: a });
      db.prepare('DELETE FROM file_merges WHERE library_id = ?').run(libA);
    });
  });

  describe('GET /folders/info', () => {
    it('returns the folder totals', async () => {
      const res = await get('/folders/info?path=photos');
      expect(res.status).toBe(200);
      expect(res.body.folder).toMatchObject({
        path: 'photos',
        name: 'photos',
        fileCount: 3,
        directFileCount: 2,
        directoryCount: 1,
        missingCount: 0,
        totalSize: 30,
        pinnedFileIds: [],
        previewFileIds: [ids['photos/a.png'], ids['photos/b.jpg']],
      });
      const filtered = await get('/folders/info?path=photos&q=cat');
      expect(filtered.body.folder).toMatchObject({ fileCount: 1, directFileCount: 0 });
    });

    it('rejects a bad query and an unknown folder', async () => {
      await get(`/folders/info?q=${encodeURIComponent('(')}`).expect(400);
      await get('/folders/info?path=nope').expect(404);
    });
  });

  describe('GET /folders/complete', () => {
    it('completes subfolder names', async () => {
      const res = await get('/folders/complete?path=&prefix=PH');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ directories: ['photos'] });
      expect((await get('/folders/complete?path=photos')).body).toEqual({ directories: ['old'] });
      expect((await get('/folders/complete?path=nope')).body).toEqual({ directories: [] });
      expect((await get('/folders/complete?limit=1')).body.directories).toHaveLength(1);
    });

    it('rejects a bad path, prefix or limit', async () => {
      await get(`/folders/complete?path=${encodeURIComponent('..')}`).expect(400);
      await get('/folders/complete?prefix=a&prefix=b').expect(400);
      await get('/folders/complete?limit=x').expect(400);
    });
  });

  describe('folder previews', () => {
    it('pins and clears the previews of a folder', async () => {
      const pins = [ids['e.png']!, ids['photos/old/c.png']!];
      await send('put', '/folders/previews', { path: 'photos', fileIds: pins }).expect(204);
      const pinned = await get('/folders');
      expect(pinned.body.entries[1]).toMatchObject({
        path: 'photos',
        pinned: true,
        previewFileIds: pins,
      });
      const info = await get('/folders/info?path=photos');
      expect(info.body.folder).toMatchObject({ pinnedFileIds: pins, previewFileIds: pins });

      await send('delete', '/folders/previews?path=photos').expect(204);
      const cleared = await get('/folders');
      expect(cleared.body.entries[1]).toMatchObject({ pinned: false });
    });

    it('pins the root', async () => {
      await send('put', '/folders/previews', { path: '', fileIds: [ids['e.png']] }).expect(204);
      const info = await get('/folders/info');
      expect(info.body.folder.pinnedFileIds).toEqual([ids['e.png']]);
      await send('delete', '/folders/previews').expect(204);
    });

    it('returns 404 with the id of a file outside the library', async () => {
      const res = await send('put', '/folders/previews', {
        path: 'photos',
        fileIds: [ids['e.png'], fileB],
      });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'File not found', fileId: fileB });
    });

    it('rejects a bad body and an unknown folder', async () => {
      await send('put', '/folders/previews', { fileIds: [1] }).expect(400);
      await send('put', '/folders/previews', { path: '../x', fileIds: [1] }).expect(400);
      await send('put', '/folders/previews', { path: 'photos', fileIds: [] }).expect(400);
      await send('put', '/folders/previews', { path: 'photos', fileIds: [0] }).expect(400);
      await send('put', '/folders/previews', {
        path: 'photos',
        fileIds: Array.from({ length: 501 }, (_, i) => i + 1),
      }).expect(400);
      const res = await send('put', '/folders/previews', {
        path: 'nope',
        fileIds: [ids['e.png']],
      });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Folder not found' });
      await send('delete', `/folders/previews?path=${encodeURIComponent('../x')}`).expect(400);
    });

    it('needs can_tag_files', async () => {
      const body = { path: 'photos', fileIds: [ids['e.png']] };
      await send('put', '/folders/previews', body, carol).expect(403);
      await send('delete', '/folders/previews?path=photos', undefined, carol).expect(403);
    });
  });
});

describe('default folder previews', () => {
  it('come from every file type that the preview service supports', async () => {
    const db = createTestDb();
    const services = createServices(db, openDatabase(':memory:'));
    const textPreviews: PreviewGenerator = {
      kind: 'text',
      extensions: ['txt'],
      generate: async () => null,
    };
    services.previewService = new PreviewService(openDatabase(':memory:'), {
      generators: [textPreviews],
    });
    const { app } = createTestApp(db, services);
    const user = await loginTestUser(app, db);
    const libraryId = libOps.createLibrary(db, 'A', '/data/a');
    libOps.addMember(db, libraryId, user.user.id, 'owner');
    const add = (api: string) => {
      const stored = Path.join(...api.split('/'));
      const id = createFile(db, `hash-${api}`, 10);
      createLocation(db, stored, libraryId, id, locationMetadata(stored, 0, 0));
      return id;
    };
    add('d/a.png');
    const text = add('d/b.txt');

    const res = await request(app)
      .get(`/api/libraries/${libraryId}/folders`)
      .set('Cookie', user.cookie);
    expect(res.body.entries[0]).toMatchObject({ path: 'd', previewFileIds: [text] });
    db.close();
  });
});
